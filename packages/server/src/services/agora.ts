import { RtcTokenBuilder, RtmTokenBuilder, RtcRole } from 'agora-token';

const APP_ID = process.env.AGORA_APP_ID!;
const APP_CERTIFICATE = process.env.AGORA_APP_CERTIFICATE!;
const TOKEN_EXPIRE_TIME = 3600; // 1 hour in seconds

if (!APP_ID || !APP_CERTIFICATE) {
  throw new Error('AGORA_APP_ID and AGORA_APP_CERTIFICATE must be set');
}

export interface AgoraTokens {
  rtcToken: string;
  rtmToken: string;
  appId: string;
}

export const generateAgoraTokens = (channelName: string, uid: number): AgoraTokens => {
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpireTime = currentTimestamp + TOKEN_EXPIRE_TIME;

  // Generate RTC token for voice/video
  const rtcToken = RtcTokenBuilder.buildTokenWithUid(
    APP_ID,
    APP_CERTIFICATE,
    channelName,
    uid,
    RtcRole.PUBLISHER,
    privilegeExpireTime
  );

  // Generate RTM token for chat and signaling
  const rtmToken = RtmTokenBuilder.buildToken(
    APP_ID,
    APP_CERTIFICATE,
    uid.toString(),
    privilegeExpireTime
  );

  return {
    rtcToken,
    rtmToken,
    appId: APP_ID,
  };
};

export const generateRTCToken = (channelName: string, uid: number): string => {
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpireTime = currentTimestamp + TOKEN_EXPIRE_TIME;

  return RtcTokenBuilder.buildTokenWithUid(
    APP_ID,
    APP_CERTIFICATE,
    channelName,
    uid,
    RtcRole.PUBLISHER,
    privilegeExpireTime
  );
};

export const generateRTMToken = (uid: number): string => {
  const currentTimestamp = Math.floor(Date.now() / 1000);
  const privilegeExpireTime = currentTimestamp + TOKEN_EXPIRE_TIME;

  return RtmTokenBuilder.buildToken(
    APP_ID,
    APP_CERTIFICATE,
    uid.toString(),
    privilegeExpireTime
  );
};
