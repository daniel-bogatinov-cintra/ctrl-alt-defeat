import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET() {
    // Return list of recent retros (limit 10 for landing page)
    try {
        const retros = await prisma.retro.findMany({
            take: 10,
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                shareId: true,
                title: true,
                teamName: true,
                createdAt: true,
                _count: {
                    select: { participants: true, memes: true }
                }
            }
        });
        return NextResponse.json(retros);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to fetch retros' }, { status: 500 });
    }
}

export async function POST(request: Request) {
    try {
        const body = await request.json();
        const { title, teamName, maxVotes } = body;

        if (!title) {
            return NextResponse.json({ error: 'Title is required' }, { status: 400 });
        }

        // Generate a simple shareId (8 chars)
        const shareId = crypto.randomUUID().split('-')[0];

        const retro = await prisma.retro.create({
            data: {
                title,
                teamName,
                maxVotesPerParticipant: maxVotes ? Number(maxVotes) : 3,
                shareId,
                lanes: {
                    create: [
                        { title: 'Causing annoyance', order: 0 },
                        { title: 'Made me happy', order: 1 },
                        { title: 'Made me sad', order: 2 },
                        { title: 'I want to thank', order: 3 },
                        { title: 'Stuff we pinky swore on', order: 4, type: 'action' },
                    ]
                }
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
                    }
                }
            }
        });

        // Ensure lanes array is always present in response
        const response = {
            ...retro,
            lanes: retro.lanes || []
        };

        return NextResponse.json(response);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to create retro' }, { status: 500 });
    }
}
