import { useState, useRef, useEffect, useCallback } from 'react';
import {
    Play,
    Pause,
    Download,
    FileText,
    Folder,
    ChevronDown,
    ChevronUp,
    Music,
    Mic,
    Film,
    Copy,
    Check,
    Youtube,
    FileSpreadsheet,
    FileCode,
    Archive,
    Presentation,
} from 'lucide-react';
import { getImageUrl } from '../utils/imageUtils';
import { downloadFile as nativeDownloadFile } from '../utils/downloadHelper';
import { formatDuration, formatFileSize, extractYouTubeInfo } from '../utils/mediaAttachments';
import { extractPaletteFromImageSource } from '../utils/audioMetadata';
import audioPlaybackManager from '../utils/audioPlaybackManager';
import VideoPlayer from './VideoPlayer';
import PostImageGallery from './PostImageGallery';
import './PostAttachments.css';

const FILE_TYPE_META = {
    pptx: { label: 'PowerPoint Sunumu', icon: Presentation },
    ppt: { label: 'PowerPoint Sunumu', icon: Presentation },
    ppsx: { label: 'PowerPoint Gösterisi', icon: Presentation },
    odp: { label: 'Sunum Belgesi', icon: Presentation },
    doc: { label: 'Word Belgesi', icon: FileText },
    docx: { label: 'Word Belgesi', icon: FileText },
    odt: { label: 'Metin Belgesi', icon: FileText },
    rtf: { label: 'Zengin Metin Belgesi', icon: FileText },
    xls: { label: 'Excel Tablosu', icon: FileSpreadsheet },
    xlsx: { label: 'Excel Tablosu', icon: FileSpreadsheet },
    xlsm: { label: 'Excel Makrolu Tablo', icon: FileSpreadsheet },
    ods: { label: 'Hesap Tablosu', icon: FileSpreadsheet },
    csv: { label: 'CSV Veri Tablosu', icon: FileSpreadsheet },
    html: { label: 'HTML Web Belgesi', icon: FileCode },
    htm: { label: 'HTML Web Belgesi', icon: FileCode },
    css: { label: 'CSS Stil Dosyası', icon: FileCode },
    js: { label: 'JavaScript Dosyası', icon: FileCode },
    jsx: { label: 'React JSX Dosyası', icon: FileCode },
    ts: { label: 'TypeScript Dosyası', icon: FileCode },
    json: { label: 'JSON Veri Dosyası', icon: FileCode },
    xml: { label: 'XML Belgesi', icon: FileCode },
    py: { label: 'Python Betiği', icon: FileCode },
    zip: { label: 'ZIP Arşivi', icon: Archive },
    rar: { label: 'RAR Arşivi', icon: Archive },
    '7z': { label: '7z Arşivi', icon: Archive },
    tar: { label: 'TAR Arşivi', icon: Archive },
    gz: { label: 'GZip Arşivi', icon: Archive },
    txt: { label: 'Düz Metin Belgesi', icon: FileText },
    md: { label: 'Markdown Belgesi', icon: FileText },
    pdf: { label: 'PDF Belgesi', icon: FileText },
};

const InlineYouTubeFacade = ({ url, youtubeId }) => {
    const [active, setActive] = useState(false);
    const id = youtubeId || extractYouTubeInfo(url)?.id;
    if (!id) return null;

    return (
        <div className="pa-youtube-card" onClick={(e) => e.stopPropagation()}>
            {!active ? (
                <button
                    type="button"
                    className="pa-youtube-poster-btn"
                    onClick={() => setActive(true)}
                    aria-label="YouTube Videosunu Oynat"
                >
                    <img
                        src={`https://img.youtube.com/vi/${id}/hqdefault.jpg`}
                        alt="YouTube Videosu"
                        className="pa-youtube-poster-img"
                        loading="lazy"
                    />
                    <span className="pa-youtube-play-badge">
                        <Youtube size={22} strokeWidth={2} />
                        <span>Oynat</span>
                    </span>
                </button>
            ) : (
                <iframe
                    className="pa-youtube-iframe"
                    src={`https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0`}
                    title="YouTube video"
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                />
            )}
        </div>
    );
};

const AudioAttachmentCard = ({
    att,
    trackId,
    artistName,
    albumTitle,
    artworkUrl,
    onEndedNext,
    onNext,
    onPrev,
    registerPlayHandler,
}) => {
    const audioRef = useRef(null);
    const sliderRef = useRef(null);
    const [playing, setPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(att.duration || 0);
    const [scrubbingPct, setScrubbingPct] = useState(null);

    const isVoiceRecording =
        typeof att.isVoiceRecording === 'boolean'
            ? att.isVoiceRecording
            : /^ses-kaydi-\d+/i.test(String(att.name || ''));

    const src = getImageUrl(att.url);
    const resolvedCover = !isVoiceRecording && att.coverUrl ? getImageUrl(att.coverUrl) : '';
    const displayTitle = att.name || (isVoiceRecording ? 'Ses Kaydı' : 'Ses Dosyası');
    const resolvedArtwork = resolvedCover || artworkUrl || '';

    const onNextRef = useRef(onNext);
    const onPrevRef = useRef(onPrev);
    const onEndedNextRef = useRef(onEndedNext);
    onNextRef.current = onNext;
    onPrevRef.current = onPrev;
    onEndedNextRef.current = onEndedNext;

    const [palette, setPalette] = useState(() =>
        !isVoiceRecording && Array.isArray(att.palette) ? att.palette.filter(Boolean).slice(0, 3) : []
    );

    useEffect(() => {
        if (!isVoiceRecording && Array.isArray(att.palette) && att.palette.length >= 2) {
            setPalette(att.palette.filter(Boolean).slice(0, 3));
            return;
        }
        if (resolvedCover) {
            let active = true;
            extractPaletteFromImageSource(resolvedCover).then((colors) => {
                if (active && Array.isArray(colors) && colors.length >= 2) {
                    setPalette(colors);
                }
            });
            return () => {
                active = false;
            };
        }
        setPalette([]);
    }, [isVoiceRecording, resolvedCover, att.palette]);

    const startPlayback = useCallback(() => {
        const el = audioRef.current;
        if (!el) return;
        audioPlaybackManager.pauseAllExcept(el);
        el.play().catch(() => {});
    }, []);

    const pausePlayback = useCallback(() => {
        const el = audioRef.current;
        if (!el) return;
        el.pause();
    }, []);

    useEffect(() => {
        if (typeof registerPlayHandler === 'function') {
            registerPlayHandler(startPlayback);
            return () => registerPlayHandler(null);
        }
    }, [registerPlayHandler, startPlayback]);

    useEffect(() => {
        const el = audioRef.current;
        return () => {
            audioPlaybackManager.unregister(trackId, el);
        };
    }, [trackId]);

    const togglePlay = (e) => {
        e.stopPropagation();
        const el = audioRef.current;
        if (!el) return;
        if (playing) {
            pausePlayback();
        } else {
            startPlayback();
        }
    };

    const seekFromClientX = (clientX, commit = true) => {
        const trackEl = sliderRef.current;
        if (!trackEl) return;
        const rect = trackEl.getBoundingClientRect();
        const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) : 0;
        setScrubbingPct(ratio * 100);
        const targetDur = duration > 0 ? duration : (audioRef.current?.duration || 0);
        if (commit && targetDur > 0) {
            const nextTime = ratio * targetDur;
            if (audioRef.current) audioRef.current.currentTime = nextTime;
            setCurrentTime(nextTime);
        }
    };

    const extLabel = (att.ext || '.audio').replace('.', '').toUpperCase() || 'SES';
    const totalDur = duration || 0;
    const pct =
        scrubbingPct !== null
            ? scrubbingPct
            : totalDur > 0
                ? Math.max(0, Math.min(100, (currentTime / totalDur) * 100))
                : 0;

    const hasPalette = !isVoiceRecording && palette.length >= 2;
    const cardStyle = hasPalette
        ? {
              '--pa-c1': palette[0],
              '--pa-c2': palette[1],
              '--pa-c3': palette[2] || palette[0],
          }
        : undefined;

    return (
        <div
            className={`pa-audio-card ${isVoiceRecording ? 'is-voice' : 'is-file'} ${hasPalette ? 'has-palette' : ''}`}
            style={cardStyle}
            onClick={(e) => e.stopPropagation()}
        >
            <audio
                ref={audioRef}
                src={src}
                preload="metadata"
                onLoadedMetadata={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0) setDuration(d);
                    audioPlaybackManager.updateDuration(trackId, e.currentTarget);
                }}
                onDurationChange={(e) => {
                    const d = e.currentTarget.duration;
                    if (Number.isFinite(d) && d > 0) setDuration(d);
                    audioPlaybackManager.updateDuration(trackId, e.currentTarget);
                }}
                onPlay={(e) => {
                    const el = e.currentTarget;
                    setPlaying(true);
                    audioPlaybackManager.notifyPlay(trackId, el, {
                        metadata: {
                            title: displayTitle,
                            artist: artistName || 'Oxypace',
                            album: albumTitle || 'Oxypace Ses',
                            artwork: resolvedArtwork || undefined,
                        },
                        onPlay: startPlayback,
                        onPause: pausePlayback,
                        onNext: onNextRef.current ? () => onNextRef.current?.() : undefined,
                        onPrev: onPrevRef.current ? () => onPrevRef.current?.() : undefined,
                        onExternalPause: () => setPlaying(false),
                    });
                }}
                onPause={(e) => {
                    setPlaying(false);
                    audioPlaybackManager.notifyPause(trackId, e.currentTarget);
                }}
                onTimeUpdate={(e) => {
                    setCurrentTime(e.currentTarget.currentTime || 0);
                    audioPlaybackManager.updatePositionState(e.currentTarget);
                }}
                onEnded={(e) => {
                    setPlaying(false);
                    setCurrentTime(0);
                    audioPlaybackManager.notifyEnded(trackId, e.currentTarget);
                    onEndedNextRef.current?.();
                }}
            />

            {resolvedCover && (
                <div className="pa-audio-cover-wrap">
                    <img src={resolvedCover} alt="" className="pa-audio-cover-img" />
                </div>
            )}

            <button
                type="button"
                className="pa-audio-play-btn pa-audio-play-desktop"
                onClick={togglePlay}
                aria-label={playing ? 'Duraklat' : 'Oynat'}
            >
                {playing ? <Pause size={16} strokeWidth={2.3} /> : <Play size={16} strokeWidth={2.3} />}
            </button>

            <div className="pa-audio-center">
                <div className="pa-audio-top">
                    <span className="pa-audio-name" title={att.name || (isVoiceRecording ? 'Ses Kaydı' : 'Ses Dosyası')}>
                        {isVoiceRecording ? <Mic size={12} strokeWidth={2.2} /> : <Music size={12} strokeWidth={2} />}
                        <span>{att.name || (isVoiceRecording ? 'Ses Kaydı' : 'Ses Dosyası')}</span>
                    </span>
                    <span className="pa-audio-badges">
                        <span className={`pa-audio-kind-pill ${isVoiceRecording ? 'is-voice' : 'is-file'}`}>
                            {isVoiceRecording ? 'SES KAYDI' : 'SES DOSYASI'}
                        </span>
                        <span className="pa-audio-badge">{extLabel}</span>
                    </span>
                </div>

                <div className="pa-audio-play-row">
                    <button
                        type="button"
                        className="pa-audio-play-btn pa-audio-play-mobile"
                        onClick={togglePlay}
                        aria-label={playing ? 'Duraklat' : 'Oynat'}
                    >
                        {playing ? (
                            <Pause size={19} strokeWidth={2.2} fill="currentColor" />
                        ) : (
                            <Play size={19} strokeWidth={2.2} fill="currentColor" />
                        )}
                    </button>

                    <div
                        ref={sliderRef}
                        className="pa-audio-slider"
                        role="slider"
                        tabIndex={0}
                        aria-label="Ses konumu"
                        aria-valuemin={0}
                        aria-valuemax={Math.round(totalDur)}
                        aria-valuenow={Math.round(currentTime)}
                        onPointerDown={(e) => {
                            e.stopPropagation();
                            e.preventDefault();
                            seekFromClientX(e.clientX, false);
                            const onMove = (ev) => seekFromClientX(ev.clientX, false);
                            const onUp = (ev) => {
                                seekFromClientX(ev.clientX, true);
                                setScrubbingPct(null);
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                                window.removeEventListener('pointercancel', onUp);
                            };
                            window.addEventListener('pointermove', onMove);
                            window.addEventListener('pointerup', onUp);
                            window.addEventListener('pointercancel', onUp);
                        }}
                        onKeyDown={(e) => {
                            if (!audioRef.current || totalDur <= 0) return;
                            if (e.key === 'ArrowRight') {
                                e.preventDefault();
                                const next = Math.min(totalDur, (audioRef.current.currentTime || 0) + 5);
                                audioRef.current.currentTime = next;
                                setCurrentTime(next);
                            } else if (e.key === 'ArrowLeft') {
                                e.preventDefault();
                                const next = Math.max(0, (audioRef.current.currentTime || 0) - 5);
                                audioRef.current.currentTime = next;
                                setCurrentTime(next);
                            }
                        }}
                    >
                        <div className="pa-audio-track">
                            <div className="pa-audio-fill" style={{ width: `${pct}%` }} />
                        </div>
                        <div
                            className="pa-audio-thumb"
                            style={{ left: `clamp(5px, ${pct}%, calc(100% - 5px))` }}
                        />
                    </div>
                </div>

                <div className="pa-audio-meta">
                    <span className="pa-audio-duration">
                        {formatDuration(currentTime)} / {formatDuration(totalDur)}
                    </span>
                    {att.size > 0 && (
                        <span className="pa-audio-size">{formatFileSize(att.size)}</span>
                    )}
                </div>
            </div>

            <button
                type="button"
                className="pa-download-icon-btn"
                onClick={(e) => {
                    e.stopPropagation();
                    nativeDownloadFile(src, att.name || `ses.${extLabel.toLowerCase()}`);
                }}
                title="Ses Dosyasını İndir"
                aria-label="İndir"
            >
                <Download size={16} strokeWidth={2} />
            </button>
        </div>
    );
};

const FolderAttachmentCard = ({ att }) => {
    const [expanded, setExpanded] = useState(false);
    const files = Array.isArray(att.folderFiles) ? att.folderFiles : [];
    const folderLabel = att.folderName || (att.name ? att.name.replace(/\.zip$/i, '') : 'Klasör');
    const src = getImageUrl(att.url);

    return (
        <div className="pa-folder-card" onClick={(e) => e.stopPropagation()}>
            <div className="pa-folder-row">
                <div className="pa-doc-badge-box">
                    <Folder size={20} strokeWidth={1.9} />
                    <span>KLASÖR</span>
                </div>

                <div className="pa-doc-info">
                    <span className="pa-doc-name" title={folderLabel}>{folderLabel}</span>
                    <span className="pa-doc-sub">
                        {att.fileCount || files.length || 0} dosya • {formatFileSize(att.size)}
                    </span>
                </div>

                <div className="pa-folder-actions">
                    {files.length > 0 && (
                        <button
                            type="button"
                            className="pa-folder-toggle-btn"
                            onClick={() => setExpanded((v) => !v)}
                        >
                            <span>{expanded ? 'Gizle' : 'İçerik'}</span>
                            {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                        </button>
                    )}

                    <button
                        type="button"
                        className="pa-download-icon-btn"
                        onClick={() => nativeDownloadFile(src, att.name || `${folderLabel}.zip`)}
                        title="Klasörü Arşiv Olarak İndir (.zip)"
                        aria-label="İndir"
                    >
                        <Download size={16} strokeWidth={2} />
                    </button>
                </div>
            </div>

            {expanded && files.length > 0 && (
                <div className="pa-folder-tree custom-scrollbar">
                    {files.map((item, idx) => (
                        <div key={`${item.path}-${idx}`} className="pa-folder-file-row">
                            <span className="pa-folder-file-path" title={item.path}>{item.path}</span>
                            <span className="pa-folder-file-size">{formatFileSize(item.size)}</span>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

const DocumentAttachmentCard = ({ att }) => {
    const rawName = att.name || 'Belge';
    const ext = (att.ext || (rawName.includes('.') ? '.' + rawName.split('.').pop() : ''))
        .replace('.', '')
        .toLowerCase();
    const extUpper = ext ? ext.toUpperCase() : 'DOSYA';
    const meta = FILE_TYPE_META[ext] || { label: 'Dosya Eki', icon: FileText };
    const IconComp = meta.icon;
    const src = getImageUrl(att.url);

    return (
        <div
            className="pa-doc-card"
            onClick={(e) => {
                e.stopPropagation();
                nativeDownloadFile(src, rawName);
            }}
        >
            {att.kind === 'pdf' && att.thumbnailUrl ? (
                <div className="pa-pdf-thumb-box">
                    <img
                        src={getImageUrl(att.thumbnailUrl)}
                        alt={rawName}
                        className="pa-pdf-thumb-img"
                        loading="lazy"
                    />
                    <span className="pa-pdf-thumb-tag">PDF</span>
                </div>
            ) : (
                <div className="pa-doc-badge-box">
                    <IconComp size={19} strokeWidth={1.9} />
                    <span>{extUpper.slice(0, 5)}</span>
                </div>
            )}

            <div className="pa-doc-info">
                <span className="pa-doc-name" title={rawName}>{rawName}</span>
                <span className="pa-doc-sub">
                    {meta.label}
                    {att.size > 0 ? ` • ${formatFileSize(att.size)}` : ''}
                </span>
            </div>

            <button
                type="button"
                className="pa-download-icon-btn"
                onClick={(e) => {
                    e.stopPropagation();
                    nativeDownloadFile(src, rawName);
                }}
                title="Dosyayı İndir"
                aria-label="İndir"
            >
                <Download size={16} strokeWidth={2} />
            </button>
        </div>
    );
};

const PostAttachments = ({
    post,
    showVideoIdBadge = true,
    onCopyVideoId,
    copiedVideoId = false,
    postAuthor = null,
    postCaption = '',
    postMenuItems = null,
    onAuthorClick = null,
}) => {
    const audioPlayHandlersRef = useRef({});
    const attachments = Array.isArray(post?.attachments) ? post.attachments : [];
    if (attachments.length === 0) return null;

    const visualItems = attachments.filter((a) => a.kind === 'image' || a.kind === 'gif');
    const videoItems = attachments.filter((a) => a.kind === 'video' || a.kind === 'videoUrl');
    const youtubeItems = attachments.filter((a) => a.kind === 'youtube');
    const audioItems = attachments.filter((a) => a.kind === 'audio');
    const pdfItems = attachments.filter((a) => a.kind === 'pdf');
    const fileItems = attachments.filter((a) => a.kind === 'file');
    const folderItems = attachments.filter((a) => a.kind === 'folder');

    return (
        <div className="pa-stack" onClick={(e) => e.stopPropagation()}>
            {/* Visual Photos / GIFs Gallery */}
            {visualItems.length > 0 && (
                <div className="pa-visual-wrap">
                    <PostImageGallery media={visualItems.map((v) => v.url)} />
                </div>
            )}

            {/* Video Players */}
            {videoItems.map((vid, idx) => {
                const isFirst = idx === 0;
                const videoSrc = vid.kind === 'videoUrl' ? vid.url : getImageUrl(vid.url);
                const posterSrc = vid.thumbnailUrl
                    ? getImageUrl(vid.thumbnailUrl)
                    : (isFirst && post.videoThumbnail ? getImageUrl(post.videoThumbnail) : null);

                return (
                    <div key={`vid-${idx}`} className="pa-video-wrap">
                        <VideoPlayer
                            src={videoSrc}
                            poster={posterSrc}
                            qualities={isFirst ? post.videoQualities : undefined}
                            videoUrl={isFirst ? (vid.kind === 'videoUrl' ? vid.url : getImageUrl(post.videoUrl || vid.url)) : videoSrc}
                            lowVideoUrl={isFirst ? getImageUrl(post.lowVideoUrl) : undefined}
                            video144={isFirst ? getImageUrl(post.video144) : ''}
                            video360={isFirst ? getImageUrl(post.video360) : ''}
                            video720={isFirst ? getImageUrl(post.video720) : ''}
                            video1080={isFirst ? getImageUrl(post.video1080) : ''}
                            video1440={isFirst ? getImageUrl(post.video1440) : ''}
                            video2160={isFirst ? getImageUrl(post.video2160) : ''}
                            originalHeight={isFirst ? post.videoOriginalHeight : undefined}
                            className="post-video-player"
                            isProcessing={isFirst ? Boolean(post.isProcessing) : false}
                            processingProgress={isFirst ? post.processingProgress : 100}
                            processingStage={isFirst ? post.processingStage : ''}
                            estimatedTime={isFirst ? post.estimatedTime : ''}
                            postAuthor={postAuthor || post?.author || null}
                            postCaption={postCaption || post?.content || ''}
                            postMenuItems={postMenuItems}
                            onAuthorClick={onAuthorClick}
                        />
                        {isFirst && showVideoIdBadge && onCopyVideoId && (
                            <div className="post-video-id-wrapper">
                                <span
                                    className="post-video-id-badge"
                                    onClick={onCopyVideoId}
                                    title="Birlikte İzle için Video ID'sini Kopyala"
                                >
                                    <Film size={12} className="video-id-icon" />
                                    <span className="video-id-label">Video ID:</span>
                                    <code className="video-id-val">{post._id}</code>
                                    {copiedVideoId ? <Check size={12} color="#10b981" /> : <Copy size={12} className="copy-icon" />}
                                </span>
                            </div>
                        )}
                    </div>
                );
            })}

            {/* YouTube Cards */}
            {youtubeItems.map((yt, idx) => (
                <InlineYouTubeFacade key={`yt-${idx}`} url={yt.url} youtubeId={yt.youtubeId} />
            ))}

            {/* Audio Players */}
            {audioItems.map((aud, idx) => {
                const trackId = `post-${post?._id || 'att'}-aud-${idx}`;
                const artistName = post?.author?.profile?.displayName || post?.author?.username || 'Oxypace';
                const albumTitle = post?.portal?.name ? `${post.portal.name} • Oxypace` : 'Oxypace';
                const authorAvatar = post?.author?.profile?.avatar ? getImageUrl(post.author.profile.avatar) : '';
                return (
                    <AudioAttachmentCard
                        key={`aud-${idx}`}
                        att={aud}
                        trackId={trackId}
                        artistName={artistName}
                        albumTitle={albumTitle}
                        artworkUrl={authorAvatar}
                        onNext={idx < audioItems.length - 1 ? () => audioPlayHandlersRef.current[idx + 1]?.() : undefined}
                        onPrev={idx > 0 ? () => audioPlayHandlersRef.current[idx - 1]?.() : undefined}
                        onEndedNext={idx < audioItems.length - 1 ? () => audioPlayHandlersRef.current[idx + 1]?.() : undefined}
                        registerPlayHandler={(fn) => {
                            if (fn) audioPlayHandlersRef.current[idx] = fn;
                            else delete audioPlayHandlersRef.current[idx];
                        }}
                    />
                );
            })}

            {/* PDF Cards */}
            {pdfItems.map((pdf, idx) => (
                <DocumentAttachmentCard
                    key={`pdf-${idx}`}
                    att={{
                        ...pdf,
                        thumbnailUrl: pdf.thumbnailUrl || (idx === 0 ? post.pdfThumbnailUrl : ''),
                    }}
                />
            ))}

            {/* Office / Web / Code / Archive Files */}
            {fileItems.map((file, idx) => (
                <DocumentAttachmentCard key={`file-${idx}`} att={file} />
            ))}

            {/* Folder Cards */}
            {folderItems.map((folder, idx) => (
                <FolderAttachmentCard key={`folder-${idx}`} att={folder} />
            ))}
        </div>
    );
};

export default PostAttachments;

