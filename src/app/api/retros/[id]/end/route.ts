import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { triggerPusherEvent } from '@/lib/pusher';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params; // shareId

        const retro = await prisma.retro.findFirst({
            where: {
                OR: [
                    { shareId: id },
                    { id: id }
                ]
            },
            include: {
                participants: true
            }
        });

        if (!retro) {
            return NextResponse.json({ error: 'Retro not found' }, { status: 404 });
        }

        // Update retro status to feedback phase (not ended yet)
        const updated = await prisma.retro.update({
            where: { id: retro.id },
            data: { status: 'feedback' }
        });

        // Broadcast to all connected users to show feedback dialog
        await triggerPusherEvent(`retro-${retro.shareId}`, 'feedback-phase-started', {
            retroId: retro.id,
            shareId: retro.shareId,
            status: 'feedback',
            participantCount: retro.participants.length
        });

        return NextResponse.json(updated);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to start feedback phase' }, { status: 500 });
    }
}

