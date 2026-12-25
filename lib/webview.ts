/** Browsers built into other apps, where the microphone often doesn't work. */
export const inApp = (ua: string) =>
  /Instagram|FBAN|FBAV|FB_IAB|musical_ly|BytedanceWebview|TikTok|Snapchat|Twitter|LinkedInApp|Line\/|MicroMessenger|Pinterest|Reddit\/|; wv\)/i.test(ua);
