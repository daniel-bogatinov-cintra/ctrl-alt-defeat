'use client';
import { Card, CardMedia, CardContent, Typography, Box, Stack, IconButton } from '@mui/material';
import DeleteIcon from '@mui/icons-material/Delete';
import { MemeEntry } from '@/types';
import { motion } from 'framer-motion';

interface Props {
    meme: MemeEntry;
    onReact: (emoji: string) => void;
    onDelete: () => void;
    onClick?: () => void;
    currentParticipantId?: string;
}

const REACTION_OPTIONS = ['🤔'];

export default function MemeCard({ meme, onReact, onDelete, onClick, currentParticipantId }: Props) {
    let reactions: Record<string, number> = {};
    try {
        reactions = JSON.parse(meme.reactions);
    } catch (e) { }

    // Check how many votes the current user has on this meme
    const userVoteCount = currentParticipantId && (meme as any).reactionsList
        ? (meme as any).reactionsList.filter(
            (r: any) => r.participantId === currentParticipantId && r.emoji === '🤔'
        ).length
        : 0;
    const hasUserVoted = userVoteCount > 0;

    return (
        <Card
            component={motion.div}
            layout
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            onClick={onClick}
            sx={{
                overflow: 'hidden',
                position: 'relative',
                '&:hover .delete-btn': { opacity: 1 },
                cursor: onClick ? 'pointer' : 'default',
                transition: 'transform 0.2s',
                '&:hover': onClick ? { transform: 'scale(1.02)' } : {},
                flexShrink: 0
            }}
        >
            <IconButton
                className="delete-btn"
                size="small"
                onClick={(e) => {
                    e.stopPropagation();
                    onDelete();
                }}
                sx={{
                    position: 'absolute',
                    top: 4,
                    right: 4,
                    zIndex: 10,
                    bgcolor: 'rgba(0,0,0,0.5)',
                    color: 'white',
                    opacity: 0,
                    transition: 'opacity 0.2s',
                    '&:hover': { bgcolor: 'red' }
                }}
            >
                <DeleteIcon fontSize="small" />
            </IconButton>
            {meme.generatedImageUrl ? (
                <CardMedia
                    component="img"
                    image={meme.generatedImageUrl}
                    alt="Meme"
                    sx={{ bgcolor: '#000', minHeight: 200, objectFit: 'contain' }}
                />
            ) : (
                <Box sx={{
                    minHeight: 200,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    p: 3,
                    bgcolor: '#fef3c7', // Amber-100 (Sticky note yellow)
                    color: '#4b5563', // Gray-600
                    textAlign: 'center'
                }}>
                    <Typography
                        variant="h6"
                        sx={{
                            fontFamily: '"Comic Sans MS", "Chalkboard SE", sans-serif',
                            lineHeight: 1.4,
                            wordBreak: 'break-word',
                            fontStyle: 'italic'
                        }}
                    >
                        "{meme.textContent}"
                    </Typography>
                </Box>
            )}
            <CardContent sx={{ p: '12px !important' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box sx={{
                            width: 24, height: 24, borderRadius: '50%',
                            bgcolor: meme.participant?.avatarColor || '#777',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            fontSize: '0.7rem', fontWeight: 'bold'
                        }}>
                            {meme.participant?.displayName?.[0] || '?'}
                        </Box>
                        <Typography variant="caption" fontWeight="600">
                            {meme.participant?.displayName}
                        </Typography>
                    </Box>
                </Box>

            </CardContent>
            <Box sx={{ p: 1.5, pt: 0 }}>
                <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
                    {REACTION_OPTIONS.map(emoji => (
                        <Box
                            key={emoji}
                            onClick={(e) => {
                                e.stopPropagation();
                                onReact(emoji);
                            }}
                            component={motion.button}
                            whileTap={{ scale: 0.9 }}
                            sx={{
                                cursor: 'pointer',
                                outline: 'none',
                                px: 1.5, py: 0.75,
                                borderRadius: 2,
                                bgcolor: hasUserVoted ? 'rgba(139, 92, 246, 0.2)' : 'rgba(255,255,255,0.05)',
                                color: hasUserVoted ? '#d8b4fe' : 'text.secondary',
                                border: '1px solid',
                                borderColor: hasUserVoted ? 'primary.main' : 'rgba(255,255,255,0.1)',
                                display: 'flex', alignItems: 'center', gap: 0.5,
                                fontSize: '0.85rem',
                                transition: 'all 0.2s',
                                '&:hover': {
                                    bgcolor: hasUserVoted ? 'rgba(139, 92, 246, 0.3)' : 'rgba(255,255,255,0.1)'
                                }
                            }}
                        >
                            <span>{emoji}</span>
                            <span style={{ fontWeight: 600 }}>{reactions[emoji] || 0}</span>
                        </Box>
                    ))}
                </Stack>
            </Box>
        </Card >
    );
}
