import Pusher from 'pusher';

const pusherConfig = {
    appId: process.env.PUSHER_APP_ID,
    key: process.env.PUSHER_KEY,
    secret: process.env.PUSHER_SECRET,
    cluster: process.env.PUSHER_CLUSTER || 'us2',
    useTLS: true,
};

// Only initialize Pusher if all required credentials are present
export const pusherServer = 
    pusherConfig.appId && pusherConfig.key && pusherConfig.secret
        ? new Pusher(pusherConfig as { appId: string; key: string; secret: string; cluster: string; useTLS: boolean })
        : null;

// Helper function to safely trigger Pusher events
export async function triggerPusherEvent(channel: string, event: string, data: any) {
    if (pusherServer) {
        await pusherServer.trigger(channel, event, data);
    }
}
