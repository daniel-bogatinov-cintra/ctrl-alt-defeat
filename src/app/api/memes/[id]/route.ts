import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { triggerPusherEvent } from '@/lib/pusher';

export async function DELETE(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const meme = await prisma.memeEntry.findUnique({
            where: { id },
            include: { retro: true }
        });

        if (!meme) {
            return NextResponse.json({ error: 'Meme not found' }, { status: 404 });
        }

        await prisma.memeEntry.delete({
            where: { id }
        });

        // Trigger Pusher event
        await triggerPusherEvent(`retro-${meme.retro.shareId}`, 'retro-update', {
            type: 'meme-deleted',
            memeId: id
        });

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to delete meme' }, { status: 500 });
    }
}
