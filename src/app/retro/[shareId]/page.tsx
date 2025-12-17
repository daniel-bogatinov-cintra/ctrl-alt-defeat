'use client';

import { useParams, useRouter } from 'next/navigation';
import useSWR from 'swr';
import { useState, useMemo, useEffect } from 'react';
import { useLocalStorage } from '@/hooks/useLocalStorage';
import {
    Box, Typography, Button, IconButton, Chip, Stack, Fab,
    Container, AppBar, Toolbar, Avatar, Tooltip, Snackbar,
    Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions,
    InputBase, TextField, Slider
} from '@mui/material';
import ShareIcon from '@mui/icons-material/Share';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DownloadIcon from '@mui/icons-material/Download';
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { Lane, MemeEntry, Participant, Retro } from '@/types';
import MemeCard from '@/components/MemeCard';
import MemeCreator from '@/components/MemeCreator';
import ParticipantDialog from '@/components/ParticipantDialog';
import RetroTimer from '@/components/RetroTimer';
import { motion } from 'framer-motion';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import Pusher from 'pusher-js';

const fetcher = (url: string) => fetch(url).then(res => res.json());

export default function RetroPage() {
    const params = useParams();
    const router = useRouter();
    const shareId = params?.shareId as string;

    const { data: retro, mutate, error } = useSWR<Retro>(shareId ? `/api/retros/${shareId}` : null, fetcher);

    useEffect(() => {
        if (!shareId) return;
        
        // Only initialize Pusher if the key is available
        const pusherKey = process.env.NEXT_PUBLIC_PUSHER_KEY;
        if (!pusherKey) {
            console.warn('Pusher key not configured. Real-time updates will be disabled.');
            return;
        }

        const pusher = new Pusher(pusherKey, {
            cluster: process.env.NEXT_PUBLIC_PUSHER_CLUSTER || 'us2',
        });

        const channel = pusher.subscribe(`retro-${shareId}`);
        channel.bind('retro-update', () => {
            mutate();
        });
        channel.bind('lane-updated', (data: { laneId: string; title: string }) => {
            // Update the lane title in real-time by refreshing the data
            mutate();
        });
        channel.bind('feedback-phase-started', () => {
            // Feedback phase started - show outrageometer dialog to all users
            mutate();
            setEndRetroDialogOpen(true);
        });
        channel.bind('feedback-submitted', (data: { submittedCount: number; totalCount: number }) => {
            // Update feedback progress
            mutate();
        });
        channel.bind('retro-ended', (data: { allFeedbackSubmitted?: boolean }) => {
            // Retro was fully ended after all feedback submitted - refresh data
            mutate();
            // Keep dialog open if all feedback submitted so users can export PDF
            if (data?.allFeedbackSubmitted) {
                // Dialog will show PDF export button
            } else {
                setEndRetroDialogOpen(false);
            }
        });

        return () => {
            pusher.unsubscribe(`retro-${shareId}`);
            pusher.disconnect();
        };
    }, [shareId, mutate]);

    // Local storage for participants map: { [retroId]: Participant }
    const [participantsMap, setParticipantsMap] = useLocalStorage<Record<string, Participant>>('meme_retro_participants', {});

    const [creatorOpen, setCreatorOpen] = useState(false);
    const [actionDialogOpen, setActionDialogOpen] = useState(false);
    const [actionText, setActionText] = useState('');
    const [voteLimitDialogOpen, setVoteLimitDialogOpen] = useState(false);
    const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
    const [memeToDelete, setMemeToDelete] = useState<string | null>(null);
    const [timerFinishedDialogOpen, setTimerFinishedDialogOpen] = useState(false);
    const [currentLaneId, setCurrentLaneId] = useState<string>('');
    const [showShareToast, setShowShareToast] = useState(false);
    const [showRetroEndedToast, setShowRetroEndedToast] = useState(false);
    const [customLaneTitles, setCustomLaneTitles] = useState<Record<string, string>>({});
    const [viewingMeme, setViewingMeme] = useState<MemeEntry | null>(null);
    const [endRetroDialogOpen, setEndRetroDialogOpen] = useState(false);
    const [outrageScore, setOutrageScore] = useState(1);
    const [focusModeOpen, setFocusModeOpen] = useState(false);
    const [focusMemeIndex, setFocusMemeIndex] = useState(0);

    // Auto-open feedback dialog if retro is in feedback phase
    useEffect(() => {
        if (retro?.status === 'feedback' && !endRetroDialogOpen) {
            setEndRetroDialogOpen(true);
        }
    }, [retro?.status, endRetroDialogOpen]);

    const storedParticipant = retro && participantsMap[retro.id];
    // Re-find from server to get _count
    const myParticipant = retro && storedParticipant
        ? retro.participants?.find((p: Participant) => p.id === storedParticipant.id) || storedParticipant
        : null;

    // Determine if we need to show join dialog
    const showJoinDialog = !!retro && !storedParticipant;

    const handleJoin = async (name: string) => {
        if (!retro) return;
        try {
            const res = await fetch(`/api/retros/${retro.shareId}/participants`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ displayName: name })
            });
            const p = await res.json();
            setParticipantsMap(prev => ({ ...prev, [retro.id]: p }));
            mutate();
        } catch (e) {
            console.error(e);
        }
    };

    const handleCreateMeme = async (data: { templateId?: string, lines?: string[], laneId: string, textContent?: string }) => {
        if (!retro || !myParticipant) return;

        await fetch(`/api/retros/${retro.shareId}/memes`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                ...data,
                participantId: myParticipant.id
            })
        });
        mutate();
    };

    const handleReact = async (memeId: string, emoji: string) => {
        if (!myParticipant) return;

        const res = await fetch(`/api/memes/${memeId}/reactions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reaction: emoji, participantId: myParticipant.id })
        });

        // Note: When at max votes, clicking now clears votes instead of showing error
        // Only show error dialog for other error cases
        if (res.status === 403 && !res.ok) {
            const errorData = await res.json().catch(() => ({}));
            // Only show dialog if it's a true error (not the new clear-votes behavior)
            if (errorData.error && errorData.error.includes('reached')) {
                setVoteLimitDialogOpen(true);
            }
        }
        mutate();
    };



    const handleDelete = (memeId: string) => {
        setMemeToDelete(memeId);
        setDeleteDialogOpen(true);
    };

    const confirmDelete = async () => {
        if (!myParticipant || !memeToDelete) return;
        await fetch(`/api/memes/${memeToDelete}`, { method: 'DELETE' });
        setDeleteDialogOpen(false);
        setMemeToDelete(null);
        mutate();
    };

    const handleShare = () => {
        navigator.clipboard.writeText(window.location.href);
        setShowShareToast(true);
    };

    const handleExportPDF = async () => {
        if (!retro) return;

        try {
            // Get the main board element
            const boardElement = document.querySelector('[data-board-container]') as HTMLElement;
            if (!boardElement) return;

            // Store original scroll position and overflow
            const originalScrollLeft = boardElement.scrollLeft;
            const originalOverflow = boardElement.style.overflow;

            // Temporarily remove overflow to capture full content
            boardElement.style.overflow = 'visible';
            boardElement.scrollLeft = 0;

            // Create canvas from the board with full width
            const canvas = await html2canvas(boardElement, {
                scale: 2,
                useCORS: true,
                logging: false,
                backgroundColor: '#0f172a',
                width: boardElement.scrollWidth,
                height: boardElement.scrollHeight,
                windowWidth: boardElement.scrollWidth,
                windowHeight: boardElement.scrollHeight
            });

            // Restore original state
            boardElement.style.overflow = originalOverflow;
            boardElement.scrollLeft = originalScrollLeft;

            // Calculate PDF dimensions to fit content
            const imgWidth = 297; // A4 width in mm
            const pageHeight = 210; // A4 height in mm
            const imgHeight = (canvas.height * imgWidth) / canvas.width;

            // Create PDF with appropriate orientation
            const pdf = new jsPDF({
                orientation: 'landscape',
                unit: 'mm',
                format: 'a4'
            });

            // If content is taller than one page, add multiple pages
            if (imgHeight > pageHeight) {
                let heightLeft = imgHeight;
                let position = 0;

                while (heightLeft > 0) {
                    const imgData = canvas.toDataURL('image/png');
                    pdf.addImage(imgData, 'PNG', 0, position, imgWidth, imgHeight);
                    heightLeft -= pageHeight;
                    position -= pageHeight;

                    if (heightLeft > 0) {
                        pdf.addPage();
                    }
                }
            } else {
                const imgData = canvas.toDataURL('image/png');
                pdf.addImage(imgData, 'PNG', 0, 0, imgWidth, imgHeight);
            }

            // Download with retro title
            const fileName = `${retro.title.replace(/[^a-z0-9]/gi, '_')}_retro.pdf`;
            pdf.save(fileName);
        } catch (error) {
            console.error('Error exporting PDF:', error);
        }
    };

    const handleTimer = async (action: 'start' | 'stop', duration?: number) => {
        if (!retro) return;
        await fetch(`/api/retros/${retro.shareId}/timer`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, durationMinutes: duration })
        });
        mutate();
    };

    const handleTimerFinish = () => {
        setTimerFinishedDialogOpen(true);
    };

    const handleLaneTitleChange = async (laneId: string, newTitle: string) => {
        if (!retro) return;
        
        // Update local state immediately for responsive UI
        setCustomLaneTitles(prev => ({ ...prev, [laneId]: newTitle }));
        
        // Save to database
        try {
            await fetch(`/api/retros/${retro.shareId}/lanes/${laneId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ title: newTitle })
            });
            // Refresh retro data to get updated lane titles
            mutate();
        } catch (error) {
            console.error('Failed to update lane title:', error);
            // Revert on error
            setCustomLaneTitles(prev => {
                const updated = { ...prev };
                delete updated[laneId];
                return updated;
            });
        }
    };

    const filteredMemes = useMemo(() => {
        const lanes: Record<string, MemeEntry[]> = {};
        if (retro?.lanes && Array.isArray(retro.lanes) && retro.lanes.length > 0) {
            retro.lanes.forEach((l: Lane) => lanes[l.id] = []);
            if (retro.memes) {
                retro.memes.forEach((m: MemeEntry) => {
                    if (m.laneId && lanes[m.laneId]) {
                        lanes[m.laneId].push(m);
                    }
                });
            }
        }
        return lanes;
    }, [retro]);

    // Sort memes by total votes for focus mode (must be before conditional returns)
    const sortedMemesByVotes = useMemo(() => {
        if (!retro?.memes) return [];
        return [...retro.memes].sort((a, b) => {
            const aReactions = JSON.parse(a.reactions || '{}');
            const bReactions = JSON.parse(b.reactions || '{}');
            const aTotal = Object.values(aReactions).reduce((sum: number, count) => sum + (count as number), 0);
            const bTotal = Object.values(bReactions).reduce((sum: number, count) => sum + (count as number), 0);
            return bTotal - aTotal; // Descending order
        });
    }, [retro?.memes]);

    if (error) return <Box p={4}><Typography color="error">Failed to load retro.</Typography></Box>;
    if (!retro) return <Box p={4} textAlign="center"><Typography>Loading the vibes...</Typography></Box>;
    
    // Check if retro has been ended (only show simple message for old retros without feedback)
    const hasFeedbacks = retro.feedbacks && retro.feedbacks.length > 0;
    if (retro.status === 'ended' && !hasFeedbacks) {
        return (
            <Box sx={{ height: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', bgcolor: 'background.default', p: 4 }}>
                <Typography variant="h4" gutterBottom fontWeight="bold">
                    This retro has ended
                </Typography>
                <Typography variant="body1" color="text.secondary" sx={{ mb: 4, textAlign: 'center' }}>
                    The facilitator has ended this retrospective session.
                </Typography>
                <Button
                    variant="contained"
                    onClick={() => router.push('/')}
                    sx={{ borderRadius: 2, px: 4 }}
                >
                    Return to Home
                </Button>
            </Box>
        );
    }

    // Check if user has submitted feedback
    const hasSubmittedFeedback = myParticipant && retro.feedbacks?.some((f: any) => f.participantId === myParticipant.id);
    const feedbackSubmittedCount = retro.feedbacks?.length || 0;
    const totalParticipants = retro.participants?.length || 0;
    const allFeedbackSubmitted = feedbackSubmittedCount > 0 && feedbackSubmittedCount >= totalParticipants;
    const isRetroEndedWithFeedback = retro.status === 'ended' && allFeedbackSubmitted;

    // Handle "Create new" - clear session and redirect
    const handleCreateNew = () => {
        // Clear participant data from localStorage
        setParticipantsMap({});
        // Redirect to home
        router.push('/');
    };

    return (
        <Box sx={{ height: '100vh', display: 'flex', flexDirection: 'column', bgcolor: 'background.default' }}>
            {/* Header */}
            <AppBar position="static" color="transparent" elevation={0} sx={{ borderBottom: '1px solid rgba(255,255,255,0.05)' }}>
                <Toolbar>
                    <Box sx={{ flexGrow: 1 }}>
                        <Typography variant="h6" fontWeight="bold">
                            {retro.title}
                        </Typography>
                        {retro.teamName && (
                            <Typography variant="body2" color="text.secondary">
                                {retro.teamName}
                            </Typography>
                        )}
                    </Box>

                    <Stack direction="row" spacing={1} alignItems="center" mr={2}>
                        <Box sx={{ display: 'flex', ml: 1 }}>
                            {retro.participants?.slice(0, 5).map((p: Participant) => (
                                <Tooltip key={p.id} title={p.displayName}>
                                    <Avatar
                                        sx={{
                                            width: 32, height: 32,
                                            bgcolor: p.avatarColor,
                                            fontSize: '0.8rem',
                                            ml: -1, border: '2px solid #0f172a'
                                        }}
                                    >
                                        {p.displayName[0]}
                                    </Avatar>
                                </Tooltip>
                            ))}
                            {retro.participants?.length > 5 && (
                                <Avatar sx={{ width: 32, height: 32, ml: -1, fontSize: '0.8rem', bgcolor: 'grey.800' }}>
                                    +{retro.participants.length - 5}
                                </Avatar>
                            )}
                        </Box>
                    </Stack>

                    <RetroTimer
                        expiresAt={retro.timerExpiresAt}
                        onAction={handleTimer}
                        onFinish={handleTimerFinish}
                    />

                    {myParticipant && (() => {
                        const used = myParticipant._count?.reactions || 0;
                        const max = retro.maxVotesPerParticipant || 3;
                        const left = Math.max(0, max - used);
                        return (
                            <Chip
                                label={`${left} Votes Left`}
                                color={left === 0 ? 'error' : 'secondary'}
                                variant={left === 0 ? 'filled' : 'outlined'}
                                sx={{ mr: 2, fontWeight: 'bold' }}
                            />
                        );
                    })()}

                    <Button
                        startIcon={<ShareIcon />}
                        variant="outlined"
                        size="small"
                        onClick={handleShare}
                        sx={{ borderRadius: 6, mr: 1 }}
                    >
                        Share
                    </Button>
                    <Button
                        startIcon={<DownloadIcon />}
                        variant="outlined"
                        size="small"
                        onClick={handleExportPDF}
                        sx={{ borderRadius: 6, mr: 1 }}
                    >
                        Export PDF
                    </Button>
                    <Button
                        variant="contained"
                        size="small"
                        onClick={() => {
                            setFocusMemeIndex(0);
                            setFocusModeOpen(true);
                        }}
                        sx={{ borderRadius: 6, mr: 1 }}
                        disabled={sortedMemesByVotes.length === 0}
                    >
                        FOCUS
                    </Button>
                    <Button
                        variant="contained"
                        color="error"
                        size="small"
                        onClick={async () => {
                            if (!retro) return;
                            // Start feedback phase - this will broadcast to all users
                            try {
                                await fetch(`/api/retros/${retro.shareId}/end`, {
                                    method: 'POST',
                                    headers: { 'Content-Type': 'application/json' }
                                });
                                mutate();
                            } catch (error) {
                                console.error('Failed to start feedback phase:', error);
                            }
                        }}
                        disabled={retro?.status === 'feedback' || retro?.status === 'ended'}
                        sx={{ borderRadius: 6 }}
                    >
                        {retro?.status === 'feedback' ? 'Feedback Phase Active' : 'End Retro'}
                    </Button>
                </Toolbar>
            </AppBar>

            {/* Retro Ended Banner - Show when retro is ended and all feedback submitted */}
            {isRetroEndedWithFeedback && (
                <Box sx={{
                    bgcolor: 'success.dark',
                    color: 'white',
                    p: 2,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 2,
                    borderBottom: '1px solid rgba(255,255,255,0.1)'
                }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography variant="h6" sx={{ fontWeight: 'bold' }}>
                            🎉 Retro Complete!
                        </Typography>
                        <Typography variant="body2" sx={{ opacity: 0.9 }}>
                            All feedback has been collected. Export your board before creating a new retro.
                        </Typography>
                    </Box>
                    <Stack direction="row" spacing={2}>
                        <Button
                            variant="contained"
                            startIcon={<DownloadIcon />}
                            onClick={handleExportPDF}
                            sx={{
                                bgcolor: 'white',
                                color: 'success.dark',
                                fontWeight: 'bold',
                                '&:hover': {
                                    bgcolor: 'rgba(255,255,255,0.9)'
                                }
                            }}
                        >
                            Export PDF
                        </Button>
                        <Button
                            variant="outlined"
                            onClick={handleCreateNew}
                            sx={{
                                borderColor: 'white',
                                color: 'white',
                                fontWeight: 'bold',
                                '&:hover': {
                                    borderColor: 'rgba(255,255,255,0.8)',
                                    bgcolor: 'rgba(255,255,255,0.1)'
                                }
                            }}
                        >
                            Create New
                        </Button>
                    </Stack>
                </Box>
            )}

            {/* Board */}
            <Box data-board-container sx={{ flexGrow: 1, overflowX: 'auto', overflowY: 'hidden', p: 3 }}>
                <Stack
                    direction="row"
                    spacing={3}
                    sx={{
                        height: '100%',
                        minWidth: { xs: 'max-content', md: '100%' } // Allow scroll on mobile, full width on desktop
                    }}
                >
                    {retro.lanes?.map((lane: Lane) => (
                        <Box
                            key={lane.id}
                            sx={{
                                flex: '1 1 300px',
                                minWidth: { xs: '85vw', md: 300 },
                                maxWidth: { xs: '100%', md: 'none' },
                                display: 'flex',
                                flexDirection: 'column',
                                bgcolor: 'rgba(255,255,255,0.02)',
                                borderRadius: 3,
                                p: 2
                            }}
                        >
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 2, alignItems: 'center' }}>
                                <InputBase
                                    value={customLaneTitles[lane.id] ?? lane.title}
                                    onChange={(e) => setCustomLaneTitles(prev => ({ ...prev, [lane.id]: e.target.value }))}
                                    onBlur={(e) => {
                                        const newTitle = e.target.value.trim();
                                        if (newTitle && newTitle !== lane.title) {
                                            handleLaneTitleChange(lane.id, newTitle);
                                        } else if (!newTitle) {
                                            // Revert to original if empty
                                            setCustomLaneTitles(prev => {
                                                const updated = { ...prev };
                                                delete updated[lane.id];
                                                return updated;
                                            });
                                        }
                                    }}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') {
                                            e.currentTarget.blur();
                                        }
                                    }}
                                    sx={{
                                        fontWeight: 'bold',
                                        fontSize: '1rem',
                                        fontFamily: '"Roboto","Helvetica","Arial",sans-serif',
                                        flexGrow: 1,
                                        mr: 1,
                                        color: 'text.primary',
                                        cursor: 'text',
                                        '&:hover': {
                                            bgcolor: 'rgba(255,255,255,0.05)',
                                            borderRadius: 1
                                        },
                                        px: 1,
                                        py: 0.5
                                    }}
                                />
                                <Chip label={filteredMemes[lane.id]?.length || 0} size="small" sx={{ bgcolor: 'rgba(255,255,255,0.1)' }} />
                            </Box>

                            <Stack spacing={2} sx={{
                                overflowY: 'auto',
                                flexGrow: 1,
                                flexShrink: 1,
                                pr: 1,
                                pb: 2,
                                minHeight: 0,
                                '&::-webkit-scrollbar': {
                                    width: '8px',
                                },
                                '&::-webkit-scrollbar-track': {
                                    background: 'rgba(255,255,255,0.05)',
                                    borderRadius: '4px',
                                },
                                '&::-webkit-scrollbar-thumb': {
                                    background: 'rgba(139, 92, 246, 0.3)',
                                    borderRadius: '4px',
                                    '&:hover': {
                                        background: 'rgba(139, 92, 246, 0.5)',
                                    }
                                }
                            }}>
                                {lane.type === 'action' ? (
                                    <Button
                                        variant="outlined"
                                        startIcon={<AddIcon />}
                                        sx={{
                                            borderStyle: 'dashed',
                                            opacity: 0.8,
                                            '&:hover': { opacity: 1 },
                                            borderColor: 'warning.main',
                                            color: 'warning.main',
                                            justifyContent: 'flex-start',
                                            pl: 2
                                        }}
                                        onClick={() => {
                                            setCurrentLaneId(lane.id);
                                            setActionDialogOpen(true);
                                        }}
                                    >
                                        Add Action
                                    </Button>
                                ) : (
                                    <Button
                                        variant="outlined"
                                        startIcon={<AddIcon />}
                                        sx={{ borderStyle: 'dashed', opacity: 0.6, '&:hover': { opacity: 1 }, justifyContent: 'flex-start', pl: 2 }}
                                        onClick={() => {
                                            setCurrentLaneId(lane.id);
                                            setCreatorOpen(true);
                                        }}
                                    >
                                        Add Meme
                                    </Button>
                                )}

                                {filteredMemes[lane.id]?.map((meme: MemeEntry) => (
                                    <MemeCard
                                        key={meme.id}
                                        meme={meme}
                                        onReact={(emoji) => handleReact(meme.id, emoji)}
                                        onDelete={() => handleDelete(meme.id)}
                                        onClick={() => setViewingMeme(meme)}
                                        currentParticipantId={myParticipant?.id}
                                    />
                                ))}
                            </Stack>
                        </Box>
                    ))}
                </Stack>
            </Box>

            {/* Fab for Mobile/Quick Access */}
            <Fab
                color="primary"
                sx={{ position: 'fixed', bottom: 32, right: 32 }}
                onClick={() => setCreatorOpen(true)}
            >
                <AddIcon />
            </Fab>

            <ParticipantDialog
                open={showJoinDialog}
                onSubmit={handleJoin}
            />

            <MemeCreator
                open={creatorOpen}
                onClose={() => setCreatorOpen(false)}
                onSubmit={handleCreateMeme}
                lanes={retro.lanes || []}
                defaultLaneId={currentLaneId}
            />

            <Snackbar
                open={showRetroEndedToast}
                autoHideDuration={3000}
                onClose={() => setShowRetroEndedToast(false)}
                anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
            >
                <Box sx={{
                    bgcolor: 'error.main',
                    color: 'white',
                    px: 3,
                    py: 2,
                    borderRadius: 2,
                    fontWeight: 'bold',
                    textAlign: 'center'
                }}>
                    This retro has been ended by the facilitator. Redirecting...
                </Box>
            </Snackbar>

            <Snackbar
                open={showShareToast}
                autoHideDuration={2000}
                onClose={() => setShowShareToast(false)}
                message="Link copied to clipboard!"
                anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            />

            <Dialog
                open={voteLimitDialogOpen}
                onClose={() => setVoteLimitDialogOpen(false)}
                PaperProps={{
                    sx: {
                        borderRadius: 3,
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        maxWidth: 400
                    }
                }}
            >
                <DialogTitle sx={{
                    color: 'error.main',
                    fontWeight: 800,
                    pb: 1,
                    fontSize: '1.5rem'
                }}>
                    Vote Limit Reached
                </DialogTitle>
                <DialogContent>
                    <DialogContentText color="text.secondary" sx={{ fontSize: '1rem', lineHeight: 1.6 }}>
                        You've used all your votes for this retro. <br />
                        You can remove your vote from another card to regain it.
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 3, pt: 1 }}>
                    <Button
                        onClick={() => setVoteLimitDialogOpen(false)}
                        variant="contained"
                        color="primary"
                        autoFocus
                        fullWidth
                        size="large"
                        sx={{ borderRadius: 2, fontWeight: 'bold' }}
                    >
                        Got it
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={timerFinishedDialogOpen}
                onClose={() => setTimerFinishedDialogOpen(false)}
                PaperProps={{
                    sx: {
                        borderRadius: 3,
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        maxWidth: 400
                    }
                }}
            >
                <DialogTitle sx={{
                    color: 'primary.main',
                    fontWeight: 800,
                    pb: 1,
                    fontSize: '1.5rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 1
                }}>
                    Time's Up! ⏰
                </DialogTitle>
                <DialogContent>
                    <DialogContentText color="text.secondary" sx={{ fontSize: '1rem', lineHeight: 1.6 }}>
                        The discussion timer has finished. <br />
                        Wrap up your thoughts!
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 3, pt: 1 }}>
                    <Button
                        onClick={() => setTimerFinishedDialogOpen(false)}
                        variant="contained"
                        color="primary"
                        autoFocus
                        fullWidth
                        size="large"
                        sx={{ borderRadius: 2, fontWeight: 'bold' }}
                    >
                        Okay
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={actionDialogOpen}
                onClose={() => setActionDialogOpen(false)}
                PaperProps={{
                    sx: {
                        borderRadius: 3,
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        maxWidth: 500,
                        width: '100%'
                    }
                }}
            >
                <DialogTitle sx={{
                    color: 'warning.main',
                    fontWeight: 800,
                    pb: 1,
                    fontSize: '1.5rem'
                }}>
                    New Action Item
                </DialogTitle>
                <DialogContent>
                    <DialogContentText color="text.secondary" sx={{ mb: 2 }}>
                        What are we committing to?
                    </DialogContentText>
                    <TextField
                        autoFocus
                        margin="dense"
                        id="action-item"
                        label="Action Description"
                        type="text"
                        fullWidth
                        multiline
                        rows={3}
                        variant="outlined"
                        value={actionText}
                        onChange={(e) => setActionText(e.target.value)}
                        sx={{
                            '& .MuiOutlinedInput-root': {
                                borderRadius: 2,
                            }
                        }}
                    />
                </DialogContent>
                <DialogActions sx={{ p: 3, pt: 1 }}>
                    <Button onClick={() => setActionDialogOpen(false)} color="inherit">
                        Cancel
                    </Button>
                    <Button
                        onClick={() => {
                            if (actionText.trim()) {
                                handleCreateMeme({
                                    templateId: '',
                                    lines: [],
                                    laneId: currentLaneId,
                                    textContent: actionText
                                });
                                setActionText('');
                                setActionDialogOpen(false);
                            }
                        }}
                        variant="contained"
                        color="warning"
                        sx={{ borderRadius: 2, fontWeight: 'bold' }}
                    >
                        Create Action
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={deleteDialogOpen}
                onClose={() => setDeleteDialogOpen(false)}
                PaperProps={{
                    sx: {
                        borderRadius: 3,
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        maxWidth: 400
                    }
                }}
            >
                <DialogTitle sx={{
                    color: 'error.main',
                    fontWeight: 800,
                    pb: 1,
                    fontSize: '1.5rem'
                }}>
                    Delete this?
                </DialogTitle>
                <DialogContent>
                    <DialogContentText color="text.secondary" sx={{ fontSize: '1rem', lineHeight: 1.6 }}>
                        Are you sure you want to delete this card? <br />
                        This action cannot be undone.
                    </DialogContentText>
                </DialogContent>
                <DialogActions sx={{ p: 3, pt: 1 }}>
                    <Button
                        onClick={() => setDeleteDialogOpen(false)}
                        color="inherit"
                        sx={{ fontWeight: 'bold' }}
                    >
                        Cancel
                    </Button>
                    <Button
                        onClick={confirmDelete}
                        variant="contained"
                        color="error"
                        autoFocus
                        sx={{ borderRadius: 2, fontWeight: 'bold' }}
                    >
                        Delete
                    </Button>
                </DialogActions>
            </Dialog>

            <Dialog
                open={!!viewingMeme}
                onClose={() => setViewingMeme(null)}
                maxWidth="lg"
                fullWidth
                PaperProps={{
                    sx: {
                        borderRadius: { xs: 0, md: 3 },
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        m: { xs: 0, md: 2 },
                        height: { xs: '100%', md: '90vh' },
                        maxHeight: { xs: '100%', md: '90vh' },
                        width: { xs: '100%', md: 'auto' }, // Full width on mobile
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden'
                    }
                }}
            >
                {viewingMeme && (() => {
                    // Get the live meme data from retro to ensure reactions are up-to-date
                    const liveMeme = retro?.memes?.find((m: MemeEntry) => m.id === viewingMeme.id) || viewingMeme;

                    return (
                        <>
                            <DialogContent sx={{
                                p: 0,
                                display: 'flex',
                                justifyContent: 'center',
                                alignItems: 'center',
                                flex: 1,
                                minHeight: 0,
                                overflow: 'hidden'
                            }}>
                                {liveMeme.generatedImageUrl ? (
                                    <Box
                                        component="img"
                                        src={liveMeme.generatedImageUrl}
                                        alt="Meme"
                                        sx={{
                                            width: '100%',
                                            height: '100%',
                                            objectFit: 'contain',
                                            bgcolor: '#000',
                                            borderRadius: 2
                                        }}
                                    />
                                ) : (
                                    <Box sx={{
                                        width: '100%',
                                        height: '100%',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        p: 6,
                                        bgcolor: '#fef3c7',
                                        color: '#4b5563',
                                        borderRadius: 2,
                                        overflowY: 'auto'
                                    }}>
                                        <Typography
                                            variant="h3"
                                            sx={{
                                                fontFamily: '"Comic Sans MS", "Chalkboard SE", sans-serif',
                                                lineHeight: 1.4,
                                                wordBreak: 'break-word',
                                                fontStyle: 'italic',
                                                textAlign: 'center',
                                                maxWidth: '90%'
                                            }}
                                        >
                                            "{liveMeme.textContent}"
                                        </Typography>
                                    </Box>
                                )}
                            </DialogContent>
                            <DialogActions sx={{
                                p: 3,
                                pt: 2,
                                bgcolor: 'rgba(255,255,255,0.02)',
                                borderTop: '1px solid rgba(255,255,255,0.05)',
                                flexDirection: 'column',
                                alignItems: 'stretch',
                                flexShrink: 0,
                                maxHeight: '30vh', // Reduced to leave more room for image
                                overflowY: 'auto'
                            }}>
                                {liveMeme.description && (
                                    <Box sx={{ mb: 2, p: 2, bgcolor: 'rgba(139, 92, 246, 0.1)', borderRadius: 2, border: '1px solid rgba(139, 92, 246, 0.3)' }}>
                                        <Typography variant="caption" sx={{ color: 'primary.main', fontWeight: 'bold', textTransform: 'uppercase', mb: 0.5, display: 'block' }}>
                                            Description
                                        </Typography>
                                        <Typography variant="body2" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
                                            {liveMeme.description}
                                        </Typography>
                                    </Box>
                                )}
                                <Box sx={{ mb: 2, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                                    {['👀', '😡', '😕'].map(emoji => {
                                        const reactions = JSON.parse(liveMeme.reactions || '{}');
                                        const count = reactions[emoji] || 0;
                                        return (
                                            <Box
                                                key={emoji}
                                                onClick={() => handleReact(liveMeme.id, emoji)}
                                                sx={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: 0.5,
                                                    px: 1.5,
                                                    py: 0.75,
                                                    borderRadius: 2,
                                                    bgcolor: count > 0 ? 'rgba(139, 92, 246, 0.2)' : 'rgba(255,255,255,0.05)',
                                                    border: '1px solid',
                                                    borderColor: count > 0 ? 'primary.main' : 'rgba(255,255,255,0.1)',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.2s',
                                                    '&:hover': {
                                                        bgcolor: 'rgba(139, 92, 246, 0.3)',
                                                        transform: 'scale(1.05)'
                                                    }
                                                }}
                                            >
                                                <Typography sx={{ fontSize: '1.25rem' }}>{emoji}</Typography>
                                                <Typography variant="caption" fontWeight="bold" color={count > 0 ? 'primary.main' : 'text.secondary'}>
                                                    {count}
                                                </Typography>
                                            </Box>
                                        );
                                    })}
                                </Box>
                                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                                        <Box sx={{
                                            width: 36, height: 36, borderRadius: '50%',
                                            bgcolor: viewingMeme.participant?.avatarColor || '#777',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                                            fontSize: '1rem', fontWeight: 'bold'
                                        }}>
                                            {viewingMeme.participant?.displayName?.[0] || '?'}
                                        </Box>
                                        <Typography variant="body1" fontWeight="600">
                                            {viewingMeme.participant?.displayName}
                                        </Typography>
                                    </Box>
                                    <Button
                                        onClick={() => setViewingMeme(null)}
                                        variant="contained"
                                        size="large"
                                        sx={{ borderRadius: 2, px: 4, fontWeight: 'bold' }}
                                    >
                                        Close
                                    </Button>
                                </Box>
                            </DialogActions>
                        </>
                    );
                })()}
            </Dialog>

            <Dialog
                open={endRetroDialogOpen}
                onClose={() => {
                    // Allow closing if:
                    // 1. Retro is not in feedback phase
                    // 2. User has submitted feedback (they can close to see the board)
                    // 3. All feedback is submitted (retro is ended)
                    if (retro?.status !== 'feedback' || hasSubmittedFeedback || allFeedbackSubmitted) {
                        setEndRetroDialogOpen(false);
                    }
                }}
                maxWidth="md"
                fullWidth
                PaperProps={{
                    sx: {
                        borderRadius: 3,
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        overflow: 'hidden'
                    }
                }}
            >
                <DialogTitle sx={{
                    color: 'error.main',
                    fontWeight: 800,
                    pb: 1,
                    fontSize: '1.75rem',
                    textAlign: 'center'
                }}>
                    🔥 The Outrageometer 🔥
                </DialogTitle>
                <DialogContent sx={{ pt: 3 }}>
                    {!hasSubmittedFeedback && retro?.status === 'feedback' ? (
                        <>
                            <DialogContentText color="text.secondary" sx={{ mb: 3, textAlign: 'center', fontSize: '1rem' }}>
                                Rate your retro experience on the Fire Level Scale
                            </DialogContentText>

                            <Box sx={{ px: 2 }}>
                                <Slider
                                    value={outrageScore}
                                    onChange={(_, value) => setOutrageScore(value as number)}
                                    min={1}
                                    max={3}
                                    step={1}
                                    marks={[
                                        { value: 1, label: '😌' },
                                        { value: 2, label: '😐' },
                                        { value: 3, label: '😡' }
                                    ]}
                                    sx={{
                                        '& .MuiSlider-thumb': {
                                            width: 24,
                                            height: 24,
                                            bgcolor: 'error.main',
                                            '&:hover': {
                                                boxShadow: '0 0 0 8px rgba(244, 67, 54, 0.16)'
                                            }
                                        },
                                        '& .MuiSlider-track': {
                                            bgcolor: 'error.main',
                                            border: 'none'
                                        },
                                        '& .MuiSlider-rail': {
                                            bgcolor: 'rgba(255,255,255,0.1)'
                                        },
                                        '& .MuiSlider-mark': {
                                            bgcolor: 'error.main',
                                            width: 3,
                                            height: 3
                                        },
                                        '& .MuiSlider-markLabel': {
                                            fontSize: '1.5rem',
                                            top: 35
                                        }
                                    }}
                                />
                            </Box>

                            <Box sx={{
                                mt: 5,
                                p: 3,
                                bgcolor: 'rgba(244, 67, 54, 0.1)',
                                borderRadius: 2,
                                border: '1px solid rgba(244, 67, 54, 0.3)'
                            }}>
                                <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1, color: 'error.main' }}>
                                    {outrageScore === 1 && 'Low: Mildly Annoyed'}
                                    {outrageScore === 2 && 'Mid: Spicy Frustrated'}
                                    {outrageScore === 3 && 'High: Full Blazing Outrage'}
                                </Typography>
                                <Typography variant="body1" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
                                    {outrageScore === 1 && '"Yeah it was dumb, but I\'ll live."'}
                                    {outrageScore === 2 && '"I have feedback. And none of it is polite."'}
                                    {outrageScore === 3 && '"This retro is now evidence for a future court case."'}
                                </Typography>
                            </Box>
                        </>
                    ) : hasSubmittedFeedback && !allFeedbackSubmitted ? (
                        <Box sx={{ textAlign: 'center', py: 4 }}>
                            <Typography variant="h6" sx={{ mb: 2, fontWeight: 'bold' }}>
                                Waiting for others...
                            </Typography>
                            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
                                You've submitted your feedback. Waiting for all participants to complete the outrageometer.
                            </Typography>
                            <Typography variant="body2" color="text.secondary">
                                {feedbackSubmittedCount} of {totalParticipants} participants have submitted
                            </Typography>
                        </Box>
                    ) : allFeedbackSubmitted ? (
                        <Box sx={{ textAlign: 'center', py: 4 }}>
                            <Typography variant="h6" sx={{ mb: 2, fontWeight: 'bold', color: 'success.main' }}>
                                All feedback submitted! 🎉
                            </Typography>
                            <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
                                The retro is now complete. You can download the PDF export below.
                            </Typography>
                        </Box>
                    ) : (
                        <>
                            <DialogContentText color="text.secondary" sx={{ mb: 3, textAlign: 'center', fontSize: '1rem' }}>
                                Rate your retro experience on the Fire Level Scale
                            </DialogContentText>

                            <Box sx={{ px: 2 }}>
                                <Slider
                                    value={outrageScore}
                                    onChange={(_, value) => setOutrageScore(value as number)}
                                    min={1}
                                    max={3}
                                    step={1}
                                    marks={[
                                        { value: 1, label: '😌' },
                                        { value: 2, label: '😐' },
                                        { value: 3, label: '😡' }
                                    ]}
                                    sx={{
                                        '& .MuiSlider-thumb': {
                                            width: 24,
                                            height: 24,
                                            bgcolor: 'error.main',
                                            '&:hover': {
                                                boxShadow: '0 0 0 8px rgba(244, 67, 54, 0.16)'
                                            }
                                        },
                                        '& .MuiSlider-track': {
                                            bgcolor: 'error.main',
                                            border: 'none'
                                        },
                                        '& .MuiSlider-rail': {
                                            bgcolor: 'rgba(255,255,255,0.1)'
                                        },
                                        '& .MuiSlider-mark': {
                                            bgcolor: 'error.main',
                                            width: 3,
                                            height: 3
                                        },
                                        '& .MuiSlider-markLabel': {
                                            fontSize: '1.5rem',
                                            top: 35
                                        }
                                    }}
                                />
                            </Box>

                            <Box sx={{
                                mt: 5,
                                p: 3,
                                bgcolor: 'rgba(244, 67, 54, 0.1)',
                                borderRadius: 2,
                                border: '1px solid rgba(244, 67, 54, 0.3)'
                            }}>
                                <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 1, color: 'error.main' }}>
                                    {outrageScore === 1 && 'Low: Mildly Annoyed'}
                                    {outrageScore === 2 && 'Mid: Spicy Frustrated'}
                                    {outrageScore === 3 && 'High: Full Blazing Outrage'}
                                </Typography>
                                <Typography variant="body1" sx={{ fontStyle: 'italic', color: 'text.secondary' }}>
                                    {outrageScore === 1 && '"Yeah it was dumb, but I\'ll live."'}
                                    {outrageScore === 2 && '"I have feedback. And none of it is polite."'}
                                    {outrageScore === 3 && '"This retro is now evidence for a future court case."'}
                                </Typography>
                            </Box>
                        </>
                    )}
                </DialogContent>
                <DialogActions sx={{ p: 3, pt: 2 }}>
                    {!hasSubmittedFeedback && retro?.status === 'feedback' ? (
                        <>
                            <Button
                                onClick={() => setEndRetroDialogOpen(false)}
                                color="inherit"
                                sx={{ fontWeight: 'bold' }}
                                disabled
                            >
                                Cancel
                            </Button>
                            <Button
                                onClick={async () => {
                                    if (!retro || !myParticipant) return;
                                    
                                    try {
                                        await fetch(`/api/retros/${retro.shareId}/feedback`, {
                                            method: 'POST',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({
                                                participantId: myParticipant.id,
                                                outrageScore
                                            })
                                        });
                                        mutate();
                                    } catch (error) {
                                        console.error('Failed to submit feedback:', error);
                                    }
                                }}
                                variant="contained"
                                color="error"
                                sx={{ borderRadius: 2, fontWeight: 'bold', px: 3 }}
                            >
                                Submit Feedback
                            </Button>
                        </>
                    ) : allFeedbackSubmitted ? (
                        <>
                            <Button
                                onClick={async () => {
                                    // Export PDF
                                    await handleExportPDF();
                                }}
                                variant="contained"
                                color="primary"
                                startIcon={<DownloadIcon />}
                                sx={{ borderRadius: 2, fontWeight: 'bold', px: 3 }}
                            >
                                Export PDF
                            </Button>
                            <Button
                                onClick={handleCreateNew}
                                variant="outlined"
                                color="primary"
                                sx={{ borderRadius: 2, fontWeight: 'bold', px: 3 }}
                            >
                                Create New
                            </Button>
                        </>
                    ) : (
                        <Button
                            onClick={() => setEndRetroDialogOpen(false)}
                            color="inherit"
                            sx={{ fontWeight: 'bold' }}
                            disabled
                        >
                            Waiting...
                        </Button>
                    )}
                </DialogActions>
            </Dialog>

            {/* Focus Mode Modal */}
            <Dialog
                open={focusModeOpen}
                onClose={() => setFocusModeOpen(false)}
                maxWidth="xl"
                fullWidth
                PaperProps={{
                    sx: {
                        borderRadius: { xs: 0, md: 3 },
                        bgcolor: 'background.paper',
                        backgroundImage: 'none',
                        border: '1px solid rgba(255,255,255,0.1)',
                        m: { xs: 0, md: 2 },
                        height: { xs: '100%', md: '90vh' },
                        maxHeight: { xs: '100%', md: '90vh' },
                        width: { xs: '100%', md: 'auto' },
                        display: 'flex',
                        flexDirection: 'column',
                        overflow: 'hidden'
                    }
                }}
            >
                {sortedMemesByVotes.length > 0 && (() => {
                    const currentMeme = sortedMemesByVotes[focusMemeIndex];
                    const reactions = JSON.parse(currentMeme.reactions || '{}');
                    const totalVotes = Object.values(reactions).reduce((sum: number, count) => sum + (count as number), 0);

                    return (
                        <>
                            <DialogTitle sx={{
                                fontWeight: 800,
                                fontSize: '1.75rem',
                                textAlign: 'center',
                                pb: 1
                            }}>
                                🔥 No going back now! 🔥
                            </DialogTitle>
                            <DialogContent sx={{
                                p: 0,
                                display: 'flex',
                                flexDirection: { xs: 'column', md: 'row' }, // Stack on mobile, row on desktop
                                flex: 1,
                                minHeight: 0,
                                overflow: 'hidden'
                            }}>
                                {/* LEFT SIDE: Meme Content */}
                                <Box sx={{
                                    flex: 1,
                                    display: 'flex',
                                    flexDirection: 'column',
                                    minWidth: 0,
                                    height: '100%',
                                    overflow: 'hidden',
                                    borderRight: { xs: 'none', md: '1px solid rgba(255,255,255,0.1)' },
                                    borderBottom: { xs: '1px solid rgba(255,255,255,0.1)', md: 'none' }
                                }}>
                                    <Box sx={{ p: 2, pb: 0, textAlign: 'center', flexShrink: 0 }}>
                                        <Typography variant="body2" color="text.secondary">
                                            Meme {focusMemeIndex + 1} of {sortedMemesByVotes.length} • {totalVotes} vote{totalVotes !== 1 ? 's' : ''}
                                        </Typography>
                                    </Box>

                                    {/* Image Container */}
                                    <Box sx={{
                                        flex: 1,
                                        minHeight: 0,
                                        width: '100%',
                                        p: 1,
                                        display: 'flex',
                                        justifyContent: 'center',
                                        alignItems: 'center',
                                        overflow: 'hidden'
                                    }}>
                                        {currentMeme.generatedImageUrl ? (
                                            <Box
                                                component="img"
                                                src={currentMeme.generatedImageUrl}
                                                alt="Meme"
                                                sx={{
                                                    width: '100%',
                                                    height: '100%',
                                                    objectFit: 'contain',
                                                    bgcolor: '#000',
                                                    borderRadius: 2
                                                }}
                                            />
                                        ) : (
                                            <Box sx={{
                                                width: '100%',
                                                height: '100%',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                p: 4,
                                                bgcolor: '#fef3c7',
                                                color: '#4b5563',
                                                borderRadius: 2,
                                                overflowY: 'auto'
                                            }}>
                                                <Typography
                                                    variant="h4"
                                                    sx={{
                                                        fontFamily: '"Comic Sans MS", "Chalkboard SE", sans-serif',
                                                        lineHeight: 1.4,
                                                        wordBreak: 'break-word',
                                                        fontStyle: 'italic',
                                                        textAlign: 'center',
                                                        maxWidth: '90%'
                                                    }}
                                                >
                                                    "{currentMeme.textContent}"
                                                </Typography>
                                            </Box>
                                        )}
                                    </Box>

                                    {/* Footer Container */}
                                    <Box sx={{
                                        width: '100%',
                                        flexShrink: 0,
                                        maxHeight: '35vh',
                                        overflowY: 'auto',
                                        px: 3,
                                        pb: 2
                                    }}>
                                        {currentMeme.description && (
                                            <Box sx={{ mb: 2, p: 2, bgcolor: 'rgba(139, 92, 246, 0.1)', borderRadius: 2, border: '1px solid rgba(139, 92, 246, 0.3)', width: '100%' }}>
                                                <Typography variant="caption" sx={{ color: 'primary.main', fontWeight: 'bold', textTransform: 'uppercase', mb: 0.5, display: 'block' }}>
                                                    Description
                                                </Typography>
                                                <Typography variant="body2" sx={{ color: 'text.secondary', fontStyle: 'italic' }}>
                                                    {currentMeme.description}
                                                </Typography>
                                            </Box>
                                        )}

                                        {/* Vote Display */}
                                        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', justifyContent: 'center', width: '100%' }}>
                                            {['👀', '😡', '😕'].map(emoji => {
                                                const count = reactions[emoji] || 0;
                                                return (
                                                    <Box
                                                        key={emoji}
                                                        sx={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: 0.75,
                                                            px: 2,
                                                            py: 1,
                                                            borderRadius: 2,
                                                            bgcolor: count > 0 ? 'rgba(139, 92, 246, 0.2)' : 'rgba(255,255,255,0.05)',
                                                            border: '1px solid',
                                                            borderColor: count > 0 ? 'primary.main' : 'rgba(255,255,255,0.1)',
                                                        }}
                                                    >
                                                        <Typography sx={{ fontSize: '1.5rem' }}>{emoji}</Typography>
                                                        <Typography variant="h6" fontWeight="bold" color={count > 0 ? 'primary.main' : 'text.secondary'}>
                                                            {count}
                                                        </Typography>
                                                    </Box>
                                                );
                                            })}
                                        </Box>
                                    </Box>
                                </Box>

                                {/* RIGHT SIDE: Action Items Panel */}
                                <Box sx={{
                                    width: { xs: '100%', md: 350 },
                                    flexShrink: 0,
                                    height: { md: '100%' }, // Full height on desktop
                                    maxHeight: { xs: '40vh', md: '100%' }, // Limit height on mobile
                                    bgcolor: { xs: 'transparent', md: 'rgba(0,0,0,0.2)' },
                                    display: 'flex',
                                    flexDirection: 'column',
                                    p: 2,
                                    borderLeft: { md: '1px solid rgba(255,255,255,0.05)' }
                                }}>
                                    <Typography variant="h6" sx={{ fontWeight: 'bold', mb: 2, display: 'flex', alignItems: 'center', gap: 1 }}>
                                        <Box component="span" sx={{ fontSize: '1.25rem' }}>🤝</Box> Actions
                                    </Typography>

                                    <Box sx={{ flex: 1, overflowY: 'auto', mb: 2, pr: 1 }}>
                                        {retro.lanes.find(l => l.type === 'action')?.id && (
                                            filteredMemes[retro.lanes.find(l => l.type === 'action')!.id]?.length > 0 ? (
                                                <Stack spacing={1}>
                                                    {filteredMemes[retro.lanes.find(l => l.type === 'action')!.id].map((action: MemeEntry) => (
                                                        <Box
                                                            key={action.id}
                                                            sx={{
                                                                p: 1.5,
                                                                bgcolor: 'rgba(255,255,255,0.05)',
                                                                borderRadius: 2,
                                                                border: '1px solid rgba(255,255,255,0.1)',
                                                                display: 'flex',
                                                                justifyContent: 'space-between',
                                                                alignItems: 'center'
                                                            }}
                                                        >
                                                            <Typography variant="body2">{action.textContent}</Typography>
                                                            <IconButton
                                                                size="small"
                                                                color="error"
                                                                onClick={() => {
                                                                    setMemeToDelete(action.id);
                                                                    setDeleteDialogOpen(true);
                                                                }}
                                                            >
                                                                <Box component="span" className="material-icons" sx={{ fontSize: '1rem' }}>delete</Box>
                                                            </IconButton>
                                                        </Box>
                                                    ))}
                                                </Stack>
                                            ) : (
                                                <Typography variant="body2" color="text.secondary" fontStyle="italic" align="center" sx={{ mt: 4 }}>
                                                    No "Pinky Swears" yet...
                                                </Typography>
                                            )
                                        )}
                                    </Box>

                                    <Box component="form" onSubmit={async (e) => {
                                        e.preventDefault();
                                        const actionLane = retro.lanes.find(l => l.type === 'action');
                                        if (actionLane && actionText.trim()) {
                                            await handleCreateMeme({
                                                laneId: actionLane.id,
                                                textContent: actionText
                                            });
                                            setActionText('');
                                        }
                                    }}>
                                        <TextField
                                            fullWidth
                                            size="small"
                                            placeholder="Add action item..."
                                            value={actionText}
                                            onChange={(e) => setActionText(e.target.value)}
                                            InputProps={{
                                                endAdornment: (
                                                    <IconButton type="submit" disabled={!actionText.trim()} color="primary">
                                                        <AddIcon />
                                                    </IconButton>
                                                )
                                            }}
                                            sx={{
                                                '& .MuiOutlinedInput-root': {
                                                    bgcolor: 'rgba(255,255,255,0.05)'
                                                }
                                            }}
                                        />
                                    </Box>
                                </Box>
                            </DialogContent>
                            <DialogActions sx={{ p: 3, pt: 2, justifyContent: 'space-between', bgcolor: 'rgba(255,255,255,0.02)', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                                <Button
                                    startIcon={<ChevronLeftIcon />}
                                    onClick={() => setFocusMemeIndex(Math.max(0, focusMemeIndex - 1))}
                                    disabled={focusMemeIndex === 0}
                                    variant="outlined"
                                    sx={{ borderRadius: 2 }}
                                >
                                    Previous
                                </Button>
                                <Button
                                    onClick={() => setFocusModeOpen(false)}
                                    variant="contained"
                                    sx={{ borderRadius: 2, px: 4, fontWeight: 'bold' }}
                                >
                                    Close
                                </Button>
                                <Button
                                    endIcon={<ChevronRightIcon />}
                                    onClick={() => setFocusMemeIndex(Math.min(sortedMemesByVotes.length - 1, focusMemeIndex + 1))}
                                    disabled={focusMemeIndex === sortedMemesByVotes.length - 1}
                                    variant="outlined"
                                    sx={{ borderRadius: 2 }}
                                >
                                    Next
                                </Button>
                            </DialogActions>
                        </>
                    );
                })()}
            </Dialog>
        </Box >
    );
}
