import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { triggerPusherEvent } from '@/lib/pusher';

export async function PATCH(
    request: Request,
    { params }: { params: Promise<{ id: string; laneId: string }> }
) {
    try {
        const { id, laneId } = await params;
        const body = await request.json();
        const { title } = body;

        if (!title || title.trim() === '') {
            return NextResponse.json({ error: 'Title is required' }, { status: 400 });
        }

        // Verify the retro exists
        const retro = await prisma.retro.findFirst({
            where: {
                OR: [
                    { shareId: id },
                    { id: id }
                ]
            }
        });

        if (!retro) {
            return NextResponse.json({ error: 'Retro not found' }, { status: 404 });
        }

        // Update the lane
        const updatedLane = await prisma.lane.update({
            where: { id: laneId },
            data: { title: title.trim() }
        });

        // Trigger Pusher event for real-time updates
        await triggerPusherEvent(`retro-${retro.shareId}`, 'lane-updated', {
            laneId: updatedLane.id,
            title: updatedLane.title
        });

        return NextResponse.json(updatedLane);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to update lane' }, { status: 500 });
    }
}

