import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { triggerPusherEvent } from '@/lib/pusher';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params; // memeId
        const body = await request.json();
        const { reaction, participantId } = body;

        if (!reaction) return NextResponse.json({ error: 'Reaction required' }, { status: 400 });
        if (!participantId) return NextResponse.json({ error: 'Participant ID required' }, { status: 400 });

        const meme = await prisma.memeEntry.findUnique({
            where: { id },
            include: { retro: true, reactionsList: true }
        });

        if (!meme) {
            return NextResponse.json({ error: 'Meme not found' }, { status: 404 });
        }

        // Check total votes across all memes for this user
        const totalVotes = await prisma.reaction.count({
            where: {
                participantId,
                meme: { retroId: meme.retroId }
            }
        });

        // Check if user has any votes on this specific meme
        const userVotesOnThisMeme = await prisma.reaction.findMany({
            where: {
                memeId: id,
                participantId,
                emoji: reaction
            }
        });

        let updated;
        let eventType: 'reaction-added' | 'reaction-removed';

        // If user has reached max votes, clicking removes ALL their votes from this meme
        if (totalVotes >= meme.retro.maxVotesPerParticipant) {
            if (userVotesOnThisMeme.length > 0) {
                // Remove all votes from this meme
                await prisma.reaction.deleteMany({
                    where: {
                        memeId: id,
                        participantId,
                        emoji: reaction
                    }
                });

                // Update reactions count - set to zero
                const reactionsMap = JSON.parse(meme.reactions || '{}');
                reactionsMap[reaction] = Math.max(0, (reactionsMap[reaction] || 0) - userVotesOnThisMeme.length);

                updated = await prisma.memeEntry.update({
                    where: { id },
                    data: { reactions: JSON.stringify(reactionsMap) }
                });

                eventType = 'reaction-removed';
            } else {
                // User is at max votes but has no votes on this meme - no change
                const reactionsMap = JSON.parse(meme.reactions || '{}');
                updated = meme;
                eventType = 'reaction-removed';
            }
        } else {
            // User hasn't reached max votes - always add a vote (allow multiple votes on same meme)
            await prisma.reaction.create({
                data: {
                    memeId: id,
                    participantId,
                    emoji: reaction
                }
            });

            // Update reactions count
            const reactionsMap = JSON.parse(meme.reactions || '{}');
            reactionsMap[reaction] = (reactionsMap[reaction] || 0) + 1;

            updated = await prisma.memeEntry.update({
                where: { id },
                data: { reactions: JSON.stringify(reactionsMap) }
            });

            eventType = 'reaction-added';
        }

        // Trigger Pusher event
        await triggerPusherEvent(`retro-${meme.retro.shareId}`, 'retro-update', {
            type: eventType,
            memeId: id,
            reaction
        });

        return NextResponse.json(updated);
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
