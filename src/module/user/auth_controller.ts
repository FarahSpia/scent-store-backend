import {prisma} from "../../util/prisma.util.ts";
import { Prisma, UserRole } from "../../generated/prisma/client.ts";

import type { Request,Response } from "express";
import {sendSuccess,AppError} from "../../middleware/response_hanlder.ts";

import {tokenType} from "../../types/public_Types.ts";

import { 
    create_accessToken,
    create_refreshToken,
    hash_refreshToken,
    verify_accessToken,
    tokenExpiry
 } from "../../util/token.util.ts";

 import {
    hashCode,
    generateCode,
    codeProperties
 } from "../../util/code.util.ts";

import { redis } from "../../util/redis.ts";

//Logic with redis

interface otpcodeType{
    code:string,
    attempts:number,
    createdAt:number
}

const code_Sender_redis = async(phoneNumber:string)=>{
    
    if(!redis.isReady) throw new AppError("redis is diconnected",500,"REDIS_ISNOT_READY");
     
    const c = await redis.get(`OTPCODE:${phoneNumber}`);

    if(c && Date.now() - JSON.parse(c).createdAt < codeProperties.resend_Code_Time ){
        throw new AppError("please wait a minute and retry again",429,"RESEND_TIME");
    }; 
       
      const code = generateCode();
     
      const otpcode:otpcodeType = {
          code:hashCode(code),
          createdAt:Date.now(),
          attempts:0
      } 
      
      await redis.set(`OTPCODE:${phoneNumber}`,JSON.stringify(otpcode),{EX:60});
      
      return {code};
     
}

const LoginChecker_redis = async(phoneNumber:string,otpCode:string)=>{
    if(!redis.isReady) throw new AppError("redis is diconnected",500,"REDIS_ISNOT_READY");

    const c = await redis.get(`OTPCODE:${phoneNumber}`);

    if(!c){
        throw new AppError("otpCode is expired or doesnt exists",400,"EXPIRED_NOTFOUND");
    }
    const otp = JSON.parse(c) as otpcodeType;

    if(otp.attempts >= codeProperties.max_Attempts){
        throw new AppError("Excessive effort",429,"EXESSIVE_EFFORT")
    }

    if(otp.code !== hashCode(otpCode)){
        const ot:otpcodeType = {
            code:otp.code,
            createdAt:otp.createdAt,
            attempts:otp.attempts + 1
        }
       await redis.set(`OTPCODE:${phoneNumber}`,JSON.stringify(ot),{KEEPTTL:true,XX:true});

        throw new AppError("otpCode isn't valid",400,"OTP_INVALID");
    }

    await prisma.otpCode.deleteMany({ where: { phoneNumber } });
    await redis.del(`OTPCODE:${phoneNumber}`);

    const user = await prisma.user.upsert({
       where: {  phoneNumber },
       update: {},
       create: { phoneNumber },
       });
  

    const accessToken = create_accessToken({userId:user.id,role:user.role});   

    const refreshToken = create_refreshToken();
    
      await prisma.refreshToken.upsert({
        where:{userId:user.id},   
        update:{
            refreshToken:hash_refreshToken(refreshToken),
            expiresAt:tokenExpiry()
        },
        create:{
            userId:user.id,
            refreshToken:hash_refreshToken(refreshToken),
            expiresAt:tokenExpiry()
        },
    })

    
   return {user:{userId:user.id,role:user.role},accessToken:accessToken,refreshToken:refreshToken};


}


//Logic

const code_Sender = async(phoneNumber:string)=>{
    const c = await prisma.otpCode.findFirst({where:{phoneNumber}});
    
    if( c && Date.now() - c.createdAt.getTime() < codeProperties.resend_Code_Time){
        throw new AppError("please wait a minute and retry again",429,"RESEND_TIME");
    }

    const code = generateCode();
    
    await prisma.otpCode.deleteMany({where:{phoneNumber}});

    await prisma.otpCode.create({
        data:{
            phoneNumber,
            otpCode:hashCode(code),
            expiresAt:new Date(Date.now() + codeProperties.otpCode_expireTime), 
        }

    })

    
     return {code};
     
}

const LoginChecker = async(phoneNumber:string,otpCode:string)=>{
    const otp = await prisma.otpCode.findFirst({where:{phoneNumber}});
    if(!otp || otp.expiresAt < new Date()){
        throw new AppError("otpCode is expired or doesnt exists",400,"EXPIRED_NOTFOUND");
    }

    if(otp.attempts >= codeProperties.max_Attempts){
        throw new AppError("Excessive effort",429,"EXESSIVE_EFFORT")
    }

    if(otp.otpCode !== hashCode(otpCode)){
        await prisma.otpCode.update({
            where:{id:otp.id},
            data:{attempts:{increment:1}}
        })

        throw new AppError("otpCode isn't valid",400,"OTP_INVALID");
    }

    await prisma.otpCode.deleteMany({ where: { phoneNumber } });

    const user = await prisma.user.upsert({
       where: {  phoneNumber },
       update: {},
       create: { phoneNumber },
       });
  

    const accessToken = create_accessToken({userId:user.id,role:user.role});   

    const refreshToken = create_refreshToken();
    
      await prisma.refreshToken.upsert({
        where:{userId:user.id},   
        update:{
            refreshToken:hash_refreshToken(refreshToken),
            expiresAt:tokenExpiry()
        },
        create:{
            userId:user.id,
            refreshToken:hash_refreshToken(refreshToken),
            expiresAt:tokenExpiry()
        },
    })

    
   return {user:{userId:user.id,role:user.role},accessToken:accessToken,refreshToken:refreshToken};


}

interface refTokenResponse {
    accessToken?:string,
    refreshToken?:string,
}

const refresh_Token = async(refToken:string):Promise<refTokenResponse | null>=>{
    const hashedToken =  hash_refreshToken(refToken);

    const rf = await prisma.refreshToken.findFirst({where:{refreshToken:hashedToken}
        ,include:{user:{select:{role:true}}}
    });
    
     if(!rf || rf.expiresAt.getTime() < Date.now()){
         throw new AppError("refreshToken isn't valid or expired",400,"REFRESHTOKEN_INVALID");
     }
    

    const refreshToken = create_refreshToken();


    const rfToken = await prisma.refreshToken.update({
        where:{userId:rf.userId},
        data:{refreshToken :hash_refreshToken(refreshToken),expiresAt:tokenExpiry()},
        select:{refreshToken:true}
    })

    const accessToken = create_accessToken({userId:rf.userId,role:rf.user.role});

   return {accessToken,refreshToken};
}


//controller

const Login_Request = async(req:Request,res:Response)=>{
    const {phoneNumber} = req.body;
    //  const data = await code_Sender(phoneNumber);
     const data = await code_Sender_redis(phoneNumber);

     sendSuccess(res,{otpCode:data.code},{statusCode:200,message:"code sent to your phone Number",redirect:"/login/otpcode"})
    
}

const Login_Completation = async(req:Request,res:Response)=>{
    const {phoneNumber,otpCode} = req.body;
    // const data = await LoginChecker(phoneNumber,otpCode);
    const data = await LoginChecker_redis(phoneNumber,otpCode);
    const { refreshToken, ...safeData } = data;

    res.cookie('refreshToken', refreshToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/auth/refresh',
        maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    sendSuccess(res, safeData, {
        statusCode: 200,
        message: "Login done successfully",
        redirect: "/home"
    });
}

export const refreshAccessToken = async (req: Request, res: Response) => {
    const refToken = req.cookies?.refreshToken;
    if (!refToken) throw new AppError("Refresh token missing", 401, "REFRESHTOKEN_MISSING");
    
    const data = await refresh_Token(refToken);
    const { refreshToken: newRefresh, ...safeData } = data!;

    res.cookie('refreshToken', newRefresh, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/auth/refresh',
        maxAge: 7 * 24 * 60 * 60 * 1000, //7d
    });

    sendSuccess(res, safeData);
};

export const Logout = async (req: Request, res: Response) => {
    const refToken = req.cookies?.refreshToken;

    if (refToken) {
        const hashed = hash_refreshToken(refToken);
        await prisma.refreshToken.updateMany({
            where: { refreshToken: hashed },
            data: { expiresAt: new Date(0) },
        });
    }

    res.clearCookie('refreshToken', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'strict',
        path: '/auth/refresh',
    });

    sendSuccess(res, {}, { statusCode: 200, message: "Logged out successfully" });
};



export default {
     Login_Request,
     Login_Completation,
     refreshAccessToken,
     Logout

}