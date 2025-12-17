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
                        participant: true
                    },
                }
            }
        });

        if (!retro) {
            return NextResponse.json({ error: 'Retro not found' }, { status: 404 });
        }

        // Standard lanes that should exist
        const standardLanes = [
            { title: 'Causing Annoyance', order: 0, type: 'meme' },
            { title: 'Made Me Happy', order: 1, type: 'meme' },
            { title: 'Made me Sad', order: 2, type: 'meme' },
            { title: 'I Want to Thank', order: 3, type: 'meme' },
            { title: 'Stuff We Pinky Swore On', order: 4, type: 'action' },
        ];

        // Check which lanes are missing and add them
        const existingLaneTitles = new Set(retro.lanes.map(l => l.title));
        const missingLanes = standardLanes.filter(
            standard => !existingLaneTitles.has(standard.title)
        );

        if (missingLanes.length > 0) {
            // Add missing lanes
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
                            participant: true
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
