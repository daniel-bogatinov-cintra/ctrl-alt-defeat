import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { triggerPusherEvent } from '@/lib/pusher';

export async function POST(
    request: Request,
    { params }: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await params; // shareId
        const body = await request.json();
        const { participantId, outrageScore } = body;

        if (!participantId || !outrageScore) {
            return NextResponse.json({ error: 'Participant ID and outrage score are required' }, { status: 400 });
        }

        const retro = await prisma.retro.findFirst({
            where: {
                OR: [
                    { shareId: id },
                    { id: id }
                ]
            },
            include: {
                participants: true,
                feedbacks: true
            }
        });

        if (!retro) {
            return NextResponse.json({ error: 'Retro not found' }, { status: 404 });
        }

        if (retro.status !== 'feedback') {
            return NextResponse.json({ error: 'Retro is not in feedback phase' }, { status: 400 });
        }

        // Create or update feedback
        const feedback = await prisma.retroFeedback.upsert({
            where: { participantId },
            update: { outrageScore },
            create: {
                retroId: retro.id,
                participantId,
                outrageScore
            }
        });

        // Refetch to get updated feedbacks list
        const updatedRetro = await prisma.retro.findFirst({
            where: { id: retro.id },
            include: {
                participants: true,
                feedbacks: true
            }
        });

        if (!updatedRetro) {
            return NextResponse.json({ error: 'Retro not found after feedback submission' }, { status: 500 });
        }

        // Check if all participants have submitted feedback
        const allParticipantsSubmitted = updatedRetro.participants.length > 0 && 
            updatedRetro.participants.every(p => 
                updatedRetro.feedbacks.some(f => f.participantId === p.id)
            );

        // If all have submitted, end the retro and create feedback summary action item
        if (allParticipantsSubmitted) {
            await prisma.retro.update({
                where: { id: updatedRetro.id },
                data: { status: 'ended' }
            });

            // Aggregate feedback scores
            const scoreCounts = {
                1: 0, // Low: Mildly Annoyed
                2: 0, // Mid: Spicy Frustrated
                3: 0  // High: Full Blazing Outrage
            };
            
            updatedRetro.feedbacks.forEach(f => {
                if (f.outrageScore >= 1 && f.outrageScore <= 3) {
                    scoreCounts[f.outrageScore as 1 | 2 | 3]++;
                }
            });

            // Find the action lane
            const actionLane = await prisma.lane.findFirst({
                where: {
                    retroId: updatedRetro.id,
                    type: 'action'
                }
            });

            // Check if feedback summary already exists (to avoid duplicates)
            const existingFeedbackSummary = await prisma.memeEntry.findFirst({
                where: {
                    retroId: updatedRetro.id,
                    laneId: actionLane?.id,
                    textContent: {
                        contains: 'Outrageometer Results'
                    }
                }
            });

            // Create feedback summary action item if action lane exists and summary doesn't exist
            if (actionLane && !existingFeedbackSummary && updatedRetro.participants.length > 0) {
                const totalResponses = scoreCounts[1] + scoreCounts[2] + scoreCounts[3];
                const avgScore = totalResponses > 0 
                    ? ((scoreCounts[1] * 1 + scoreCounts[2] * 2 + scoreCounts[3] * 3) / totalResponses).toFixed(1)
                    : '0.0';

                // Format the feedback summary
                const feedbackSummary = `Outrageometer Results: ${scoreCounts[1]} Low (😌), ${scoreCounts[2]} Mid (😐), ${scoreCounts[3]} High (😡) | Avg: ${avgScore}/3`;

                // Use the first participant as the creator (or we could create a system participant)
                const creatorParticipant = updatedRetro.participants[0];

                await prisma.memeEntry.create({
                    data: {
                        retroId: updatedRetro.id,
                        participantId: creatorParticipant.id,
                        laneId: actionLane.id,
                        textContent: feedbackSummary,
                        reactions: '{}'
                    }
                });

                // Trigger update event to refresh the board
                await triggerPusherEvent(`retro-${updatedRetro.shareId}`, 'retro-update', {
                    type: 'meme-added'
                });
            }

            // Broadcast that retro is fully ended and PDF export is available
            await triggerPusherEvent(`retro-${updatedRetro.shareId}`, 'retro-ended', {
                retroId: updatedRetro.id,
                shareId: updatedRetro.shareId,
                status: 'ended',
                allFeedbackSubmitted: true
            });
        } else {
            // Broadcast feedback submission to update UI
            await triggerPusherEvent(`retro-${updatedRetro.shareId}`, 'feedback-submitted', {
                participantId,
                submittedCount: updatedRetro.feedbacks.length,
                totalCount: updatedRetro.participants.length
            });
        }

        return NextResponse.json({ 
            feedback, 
            allSubmitted: allParticipantsSubmitted,
            submittedCount: updatedRetro.feedbacks.length,
            totalCount: updatedRetro.participants.length
        });
    } catch (error) {
        console.error(error);
        return NextResponse.json({ error: 'Failed to submit feedback' }, { status: 500 });
    }
}

