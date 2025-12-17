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
                        }
                    }
                },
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
                            }
                        }
                    },
                    memes: {
                        include: {
                            participant: true,
                            reactionsList: true
                        },
                    }
                }
            });

            return NextResponse.json(updatedRetro);
        }

        return NextResponse.json(retro);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
