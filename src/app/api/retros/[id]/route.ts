import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params;

        const retro = await prisma.retro.findFirst({
            where: {
                OR: [
                    { shareId: id },
                    { id: id }
                ]
            },
            include: {
                lanes: {
                    orderBy: { order: 'asc' }
                },
                participants: {
                    include: {
                        _count: {
                            select: { reactions: true }
                        },
                        feedback: true
                    }
                },
                feedbacks: true,
                memes: {
                    include: {
                        participant: true,
                        reactionsList: true
                    },
                }
            }
        });

        if (!retro) {
            return NextResponse.json({ error: 'Retro not found' }, { status: 404 });
        }

        // Ensure lanes array exists (should always be included, but safety check)
        if (!retro.lanes) {
            retro.lanes = [];
        }

        // Standard lanes that should exist (matching POST endpoint)
        const standardLanes = [
            { title: 'Causing annoyance', order: 0, type: 'meme' },
            { title: 'Made me happy', order: 1, type: 'meme' },
            { title: 'Made me sad', order: 2, type: 'meme' },
            { title: 'I want to thank', order: 3, type: 'meme' },
            { title: 'Stuff we pinky swore on', order: 4, type: 'action' },
        ];

        // Check which lanes are missing by order position (not by title, since titles can be edited)
        const existingLaneOrders = new Set(retro.lanes.map(l => l.order));
        const missingLanes = standardLanes.filter(
            standard => !existingLaneOrders.has(standard.order)
        );

        if (missingLanes.length > 0) {
            // Add missing lanes only if they don't exist at that order position
            try {
                await prisma.lane.createMany({
                    data: missingLanes.map(lane => ({
                        retroId: retro.id,
                        title: lane.title,
                        order: lane.order,
                        type: lane.type
                    }))
                });

                // Refetch retro with updated lanes
                const updatedRetro = await prisma.retro.findFirst({
                    where: { id: retro.id },
                    include: {
                        lanes: {
                            orderBy: { order: 'asc' }
                        },
                        participants: {
                            include: {
                                _count: {
                                    select: { reactions: true }
                                },
                                feedback: true
                            }
                        },
                        memes: {
                            include: {
                                participant: true,
                                reactionsList: true
                            },
                        },
                        feedbacks: true
                    }
                });

                // Return updated retro if found, otherwise return original
                if (updatedRetro) {
                    return NextResponse.json({
                        ...updatedRetro,
                        lanes: Array.isArray(updatedRetro.lanes) ? updatedRetro.lanes : []
                    });
                }
            } catch (error) {
                // If lane creation fails, log error but continue with original retro
                console.error('Failed to create missing lanes:', error);
            }
        }

        // Ensure lanes array is always present in response
        // IMPORTANT: Always return the lanes array from the query result, even if empty
        const response = {
            ...retro,
            lanes: Array.isArray(retro.lanes) ? retro.lanes : []
        };

        return NextResponse.json(response);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
