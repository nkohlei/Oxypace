import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import {
    HardDrive,
    RefreshCw,
    Search,
    Trash2,
    CheckCircle2,
    AlertTriangle,
    Eye,
    ExternalLink,
    Download,
    Copy,
    Check,
    X,
    Image as ImageIcon,
    Video,
    Volume2,
    FileText,
    File,
    User,
    Globe,
    Calendar,
    LayoutGrid,
    List,
    ChevronLeft,
    ChevronRight,
    CheckSquare,
    Square,
    Pencil,
    Save,
    Link2,
    Layers,
} from 'lucide-react';
import { getImageUrl } from '../utils/imageUtils';
import './AdminR2MediaExplorer.css';

const formatBytes = (bytes) => {
    const num = Number(bytes || 0);
    if (!Number.isFinite(num) || num <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const idx = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
    const val = num / Math.pow(1024, idx);
    return `${val >= 100 || idx === 0 ? val.toFixed(0) : val.toFixed(2)} ${units[idx]}`;
};

const formatDateTime = (iso) => {
    if (!iso) return '—';
    try {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return '—';
        return d.toLocaleString('tr-TR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
        });
    } catch {
        return '—';
    }
};

const formatDateGroupTitle = (dateKey) => {
    if (!dateKey || dateKey === '0000-00-00') return 'Tarihi Bilinmeyenler';
    try {
        const [y, m, d] = dateKey.split('-').map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
        return dt.toLocaleDateString('tr-TR', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
            weekday: 'long',
            timeZone: 'UTC',
        });
    } catch {
        return dateKey;
    }
};

const CATEGORY_LABELS = {
    image: 'Görsel',
    video: 'Video',
    audio: 'Ses',
    pdf: 'PDF',
    file: 'Dosya',
    avatar: 'Avatar',
    banner: 'Kapak',
    badge: 'Rozet',
};

const SOURCE_LABELS = {
    post: 'Gönderi',
    message: 'Özel Mesaj',
    comment: 'Yorum',
    user_avatar: 'Kullanıcı Avatarı',
    user_banner: 'Kullanıcı Kapağı',
    portal_avatar: 'Portal Avatarı',
    portal_banner: 'Portal Kapağı',
    badge: 'Özel Rozet',
    blog: 'Oxypace Blog',
    feedback: 'Talep / Bildirim',
    other: 'Diğer',
};

const isImageCategory = (item) => {
    if (!item) return false;
    if (['image', 'avatar', 'banner', 'badge'].includes(item.category)) {
        return !['mp4', 'webm', 'mov', 'mkv', 'm4v', 'mp3', 'wav', 'ogg', 'm4a', 'pdf'].includes(item.ext);
    }
    return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'svg', 'bmp', 'ico'].includes(item.ext);
};

const isVideoCategory = (item) => {
    if (!item) return false;
    return item.category === 'video' || ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi'].includes(item.ext);
};

const isAudioCategory = (item) => {
    if (!item) return false;
    return item.category === 'audio' || ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'].includes(item.ext);
};

const CategoryIcon = ({ item, size = 26 }) => {
    if (isVideoCategory(item)) return <Video size={size} />;
    if (isAudioCategory(item)) return <Volume2 size={size} />;
    if (item?.category === 'pdf' || item?.ext === 'pdf') return <FileText size={size} />;
    if (isImageCategory(item)) return <ImageIcon size={size} />;
    return <File size={size} />;
};

const ThumbPreview = ({ item }) => {
    const [imgFailed, setImgFailed] = useState(false);
    const resolvedUrl = getImageUrl(item.url);

    useEffect(() => {
        setImgFailed(false);
    }, [item.url]);

    if (isImageCategory(item) && resolvedUrl && !imgFailed) {
        return (
            <img
                src={resolvedUrl}
                alt={item.fileName}
                loading="lazy"
                decoding="async"
                onError={() => setImgFailed(true)}
            />
        );
    }

    return (
        <div className="r2-thumb-placeholder">
            <CategoryIcon item={item} size={30} />
            <span className="r2-thumb-ext">
                {item.ext ? item.ext.toUpperCase() : (CATEGORY_LABELS[item.category] || 'DOSYA')}
            </span>
        </div>
    );
};

const AdminR2MediaExplorer = () => {
    const [data, setData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [error, setError] = useState('');
    const [banner, setBanner] = useState(null);

    // Filters
    const [statusFilter, setStatusFilter] = useState('all');
    const [categoryFilter, setCategoryFilter] = useState('all');
    const [sourceFilter, setSourceFilter] = useState('all');
    const [searchInput, setSearchInput] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [dateFrom, setDateFrom] = useState('');
    const [dateTo, setDateTo] = useState('');
    const [sortBy, setSortBy] = useState('date_desc');
    const [relatedGroupFilter, setRelatedGroupFilter] = useState('');
    const [viewMode, setViewMode] = useState('grid');
    const [page, setPage] = useState(1);
    const limit = 60;

    // Selection & Modals
    const [selectedKeys, setSelectedKeys] = useState(() => new Set());
    const [previewItem, setPreviewItem] = useState(null);
    const [relatedItems, setRelatedItems] = useState([]);
    const [loadingRelated, setLoadingRelated] = useState(false);
    const [isEditingDescription, setIsEditingDescription] = useState(false);
    const [descriptionDraft, setDescriptionDraft] = useState('');
    const [savingDescription, setSavingDescription] = useState(false);
    const [confirmDeleteItems, setConfirmDeleteItems] = useState(null);
    const [purging, setPurging] = useState(false);
    const [copiedKey, setCopiedKey] = useState('');

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearch(searchInput.trim());
            setPage(1);
        }, 280);
        return () => clearTimeout(timer);
    }, [searchInput]);

    const fetchMedia = useCallback(async ({ forceRefresh = false } = {}) => {
        if (forceRefresh) {
            setRefreshing(true);
        } else {
            setLoading(true);
        }
        setError('');
        try {
            const params = {
                status: statusFilter,
                category: categoryFilter,
                source: sourceFilter,
                sort: sortBy,
                page,
                limit,
            };
            if (debouncedSearch) params.search = debouncedSearch;
            if (dateFrom) params.dateFrom = dateFrom;
            if (dateTo) params.dateTo = dateTo;
            if (relatedGroupFilter) params.relatedGroupId = relatedGroupFilter;
            if (forceRefresh) params.refresh = '1';

            const res = await axios.get('/api/admin/r2-media', { params });
            setData(res.data);
        } catch (err) {
            setError(err?.response?.data?.message || 'Cloudflare R2 medya listesi yüklenemedi.');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [statusFilter, categoryFilter, sourceFilter, debouncedSearch, dateFrom, dateTo, relatedGroupFilter, sortBy, page]);

    useEffect(() => {
        fetchMedia({ forceRefresh: false });
    }, [fetchMedia]);

    // Fetch all sibling/linked media items whenever the preview modal opens for a grouped item
    useEffect(() => {
        if (!previewItem?.relatedGroupId || (previewItem.relatedCount || 0) <= 1) {
            setRelatedItems([]);
            setLoadingRelated(false);
            return;
        }
        let cancelled = false;
        setLoadingRelated(true);
        axios
            .get('/api/admin/r2-media', {
                params: {
                    relatedGroupId: previewItem.relatedGroupId,
                    limit: 100,
                    sort: 'date_desc',
                },
            })
            .then((res) => {
                if (!cancelled) {
                    setRelatedItems(Array.isArray(res.data?.items) ? res.data.items : []);
                }
            })
            .catch(() => {
                if (!cancelled) setRelatedItems([]);
            })
            .finally(() => {
                if (!cancelled) setLoadingRelated(false);
            });
        return () => {
            cancelled = true;
        };
    }, [previewItem?.relatedGroupId, previewItem?.relatedCount]);

    const openPreviewModal = useCallback((item, { startEdit = false } = {}) => {
        setPreviewItem(item);
        const initialDesc = typeof item?.fullContent === 'string' ? item.fullContent : '';
        setDescriptionDraft(initialDesc);
        setIsEditingDescription(Boolean(startEdit && item?.canEditPostDescription));
    }, []);

    const closePreviewModal = useCallback(() => {
        if (savingDescription) return;
        setPreviewItem(null);
        setIsEditingDescription(false);
        setDescriptionDraft('');
        setRelatedItems([]);
    }, [savingDescription]);

    const handleSavePostDescription = useCallback(async () => {
        if (!previewItem?.canEditPostDescription || !previewItem?.postId || savingDescription) return;
        setSavingDescription(true);
        setBanner(null);
        try {
            const targetPostId = previewItem.postId;
            const res = await axios.patch('/api/admin/r2-media/post-description', {
                postId: targetPostId,
                content: descriptionDraft,
            });
            const savedContent = typeof res.data?.content === 'string' ? res.data.content : descriptionDraft.trim();
            const savedSnippet = typeof res.data?.contextSnippet === 'string' ? res.data.contextSnippet : savedContent.slice(0, 140);

            const applyToItem = (it) => {
                if (!it || it.postId !== targetPostId) return it;
                const nextSnippet = it.isDerivedVariant
                    ? (savedSnippet ? `${savedSnippet} (optimize varyant)` : 'Aktif medya (optimize varyant)')
                    : savedSnippet;
                return {
                    ...it,
                    fullContent: savedContent,
                    contextSnippet: nextSnippet,
                };
            };

            // Instantly sync every linked media item belonging to this post across cards, list, preview & related strip
            setData((prev) => (prev && Array.isArray(prev.items) ? { ...prev, items: prev.items.map(applyToItem) } : prev));
            setPreviewItem((prev) => applyToItem(prev));
            setRelatedItems((prev) => prev.map(applyToItem));
            setDescriptionDraft(savedContent);
            setIsEditingDescription(false);
            setBanner({
                type: 'success',
                text: res.data?.message || 'Gönderi açıklaması kaydedildi ve bağlantılı tüm medyalara yansıtıldı.',
            });
        } catch (err) {
            setBanner({
                type: 'error',
                text: err?.response?.data?.message || 'Gönderi açıklaması kaydedilirken bir hata oluştu.',
            });
        } finally {
            setSavingDescription(false);
        }
    }, [previewItem, descriptionDraft, savingDescription]);

    const focusRelatedGroup = useCallback((groupId) => {
        if (!groupId) return;
        setRelatedGroupFilter(groupId);
        setStatusFilter('all');
        setCategoryFilter('all');
        setSourceFilter('all');
        setPage(1);
    }, []);

    const items = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data?.items]);
    const summary = data?.summary || {};
    const filteredSummary = data?.filteredSummary || { count: 0, bytes: 0 };
    const pagination = data?.pagination || { page: 1, totalPages: 1, totalItems: 0, limit };

    const deletedItemsOnPage = useMemo(
        () => items.filter((it) => it.status === 'deleted'),
        [items]
    );

    // Build date-grouped sections when sorting by date
    const isDateSorted = sortBy === 'date_desc' || sortBy === 'date_asc';
    const dateGroups = useMemo(() => {
        if (!isDateSorted) {
            return [{
                dateKey: 'all',
                title: sortBy === 'size_desc' ? 'Boyuta Göre Sıralı (Büyükten Küçüğe)' : 'Boyuta Göre Sıralı (Küçükten Büyüğe)',
                items,
                totalBytes: items.reduce((a, b) => a + (b.size || 0), 0),
                deletedCount: items.filter((it) => it.status === 'deleted').length,
            }];
        }
        const map = new Map();
        for (const it of items) {
            const dk = it.dateKey || '0000-00-00';
            if (!map.has(dk)) {
                map.set(dk, {
                    dateKey: dk,
                    title: formatDateGroupTitle(dk),
                    items: [],
                    totalBytes: 0,
                    deletedCount: 0,
                });
            }
            const g = map.get(dk);
            g.items.push(it);
            g.totalBytes += it.size || 0;
            if (it.status === 'deleted') g.deletedCount += 1;
        }
        return Array.from(map.values());
    }, [items, isDateSorted, sortBy]);

    // Map visible items for quick selected size calculation
    const itemByKey = useMemo(() => {
        const m = new Map();
        items.forEach((it) => m.set(it.key, it));
        return m;
    }, [items]);

    const selectedStats = useMemo(() => {
        let bytes = 0;
        let knownCount = 0;
        selectedKeys.forEach((k) => {
            const it = itemByKey.get(k);
            if (it) {
                bytes += it.size || 0;
                knownCount += 1;
            }
        });
        return { count: selectedKeys.size, bytes, knownCount };
    }, [selectedKeys, itemByKey]);

    const toggleSelectKey = (key) => {
        setSelectedKeys((prev) => {
            const next = new Set(prev);
            if (next.has(key)) next.delete(key);
            else next.add(key);
            return next;
        });
    };

    const selectAllDeletedOnPage = () => {
        setSelectedKeys((prev) => {
            const next = new Set(prev);
            deletedItemsOnPage.forEach((it) => next.add(it.key));
            return next;
        });
    };

    const selectDeletedInGroup = (groupItems) => {
        setSelectedKeys((prev) => {
            const next = new Set(prev);
            groupItems.forEach((it) => {
                if (it.status === 'deleted') next.add(it.key);
            });
            return next;
        });
    };

    const clearSelection = () => setSelectedKeys(new Set());

    const openConfirmSingleDelete = (item) => {
        setConfirmDeleteItems([item]);
    };

    const openConfirmBulkDelete = () => {
        if (selectedKeys.size === 0) return;
        const list = Array.from(selectedKeys).map((k) => itemByKey.get(k) || { key: k, fileName: k.split('/').pop(), size: 0 });
        setConfirmDeleteItems(list);
    };

    const executePermanentDelete = async () => {
        if (!confirmDeleteItems || confirmDeleteItems.length === 0 || purging) return;
        setPurging(true);
        setBanner(null);
        try {
            const keys = confirmDeleteItems.map((it) => it.key);
            const res = await axios.delete('/api/admin/r2-media', {
                data: { keys, allowActiveDelete: false },
            });
            const deletedCount = res.data?.deletedCount ?? keys.length;
            const freedBytes = res.data?.freedBytes || 0;

            setBanner({
                type: 'success',
                text: `${deletedCount} dosya Cloudflare R2 depolamasından ve veritabanı arşivinden kalıcı olarak silindi (${formatBytes(freedBytes)} alan açıldı).`,
            });

            // Clean selection & preview if removed
            setSelectedKeys((prev) => {
                const next = new Set(prev);
                keys.forEach((k) => next.delete(k));
                return next;
            });
            if (previewItem && keys.includes(previewItem.key)) {
                setPreviewItem(null);
            }
            setConfirmDeleteItems(null);
            await fetchMedia({ forceRefresh: true });
        } catch (err) {
            setBanner({
                type: 'error',
                text: err?.response?.data?.message || 'Kalıcı silme işlemi sırasında hata oluştu.',
            });
            setConfirmDeleteItems(null);
        } finally {
            setPurging(false);
        }
    };

    const handleCopyText = async (text, tag) => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedKey(tag);
            setTimeout(() => setCopiedKey(''), 1800);
        } catch {
            // ignore clipboard failure
        }
    };

    const resetFilters = () => {
        setStatusFilter('all');
        setCategoryFilter('all');
        setSourceFilter('all');
        setSearchInput('');
        setDebouncedSearch('');
        setDateFrom('');
        setDateTo('');
        setRelatedGroupFilter('');
        setSortBy('date_desc');
        setPage(1);
    };

    return (
        <div className="r2-explorer fade-in">
            {/* Header */}
            <div className="r2-header">
                <div className="r2-header-left">
                    <div className="r2-header-icon">
                        <HardDrive size={22} />
                    </div>
                    <div>
                        <div className="r2-header-title-row">
                            <h2>Cloudflare R2 Medya Depolama</h2>
                            {data?.bucketName && (
                                <span className="r2-bucket-pill">bucket: {data.bucketName}</span>
                            )}
                        </div>
                        <p className="r2-header-subtitle">
                            Platformda bugüne kadar paylaşılmış tüm aktif ve platformdan silinmiş R2 dosyalarını tarih sırasıyla inceleyin; dilediğiniz silinmiş dosyaları R2&apos;den manuel olarak kalıcı silin.
                        </p>
                    </div>
                </div>
                <div className="r2-header-actions">
                    {data?.generatedAt && (
                        <span className="r2-scan-time">
                            Son tarama: {formatDateTime(data.generatedAt)}
                        </span>
                    )}
                    <button
                        type="button"
                        className="r2-btn r2-btn-primary"
                        disabled={refreshing || loading}
                        onClick={() => fetchMedia({ forceRefresh: true })}
                    >
                        <RefreshCw size={15} className={refreshing ? 'r2-spin' : ''} />
                        {refreshing ? 'Taranıyor...' : "R2'yi Yeniden Tara"}
                    </button>
                </div>
            </div>

            {/* KPI Summary Cards */}
            <div className="r2-kpi-grid">
                <button
                    type="button"
                    className={`r2-kpi-card ${statusFilter === 'all' ? 'is-selected' : ''}`}
                    onClick={() => { setStatusFilter('all'); setPage(1); }}
                >
                    <div className="r2-kpi-label">
                        <span>Toplam R2 Dosyası</span>
                        <HardDrive size={15} />
                    </div>
                    <div className="r2-kpi-value">{(summary.totalFiles ?? 0).toLocaleString('tr-TR')}</div>
                    <div className="r2-kpi-sub">Toplam boyut: {formatBytes(summary.totalBytes)}</div>
                </button>

                <button
                    type="button"
                    className={`r2-kpi-card is-active ${statusFilter === 'active' ? 'is-selected' : ''}`}
                    onClick={() => { setStatusFilter('active'); setPage(1); }}
                >
                    <div className="r2-kpi-label">
                        <span>Aktif Platform Medyası</span>
                        <CheckCircle2 size={15} />
                    </div>
                    <div className="r2-kpi-value">{(summary.activeFiles ?? 0).toLocaleString('tr-TR')}</div>
                    <div className="r2-kpi-sub">Aktif kullanım: {formatBytes(summary.activeBytes)}</div>
                </button>

                <button
                    type="button"
                    className={`r2-kpi-card is-deleted ${statusFilter === 'deleted' ? 'is-selected' : ''}`}
                    onClick={() => { setStatusFilter('deleted'); setPage(1); }}
                >
                    <div className="r2-kpi-label">
                        <span>Platformdan Silinmiş (R2&apos;de Saklı)</span>
                        <Trash2 size={15} />
                    </div>
                    <div className="r2-kpi-value">{(summary.deletedFiles ?? 0).toLocaleString('tr-TR')}</div>
                    <div className="r2-kpi-sub">Manuel temizlenebilir alan: {formatBytes(summary.deletedBytes)}</div>
                </button>
            </div>

            {/* Feedback Banner */}
            {banner && (
                <div className={`r2-banner ${banner.type}`}>
                    <span>{banner.text}</span>
                    <button type="button" className="r2-banner-close" onClick={() => setBanner(null)}>
                        <X size={16} />
                    </button>
                </div>
            )}

            {error && (
                <div className="r2-banner error">
                    <span>{error}</span>
                    <button type="button" className="r2-banner-close" onClick={() => setError('')}>
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Filter Toolbar */}
            <div className="r2-toolbar">
                <div className="r2-toolbar-row">
                    <div className="r2-status-tabs">
                        <button
                            type="button"
                            className={`r2-status-tab ${statusFilter === 'all' ? 'active' : ''}`}
                            onClick={() => { setStatusFilter('all'); setPage(1); }}
                        >
                            Tümü
                        </button>
                        <button
                            type="button"
                            className={`r2-status-tab ${statusFilter === 'deleted' ? 'active-deleted' : ''}`}
                            onClick={() => { setStatusFilter('deleted'); setPage(1); }}
                        >
                            Silinmişler
                        </button>
                        <button
                            type="button"
                            className={`r2-status-tab ${statusFilter === 'active' ? 'active' : ''}`}
                            onClick={() => { setStatusFilter('active'); setPage(1); }}
                        >
                            Aktifler
                        </button>
                    </div>

                    <div className="r2-search-box">
                        <Search size={15} className="r2-search-icon" />
                        <input
                            type="text"
                            className="r2-input"
                            placeholder="Dosya adı, R2 yolu, @kullanıcı veya portal ara..."
                            value={searchInput}
                            onChange={(e) => setSearchInput(e.target.value)}
                        />
                        {searchInput && (
                            <button
                                type="button"
                                className="r2-search-clear"
                                onClick={() => setSearchInput('')}
                                title="Aramayı temizle"
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    <select
                        className="r2-select"
                        value={categoryFilter}
                        onChange={(e) => { setCategoryFilter(e.target.value); setPage(1); }}
                        title="Medya Türü"
                    >
                        <option value="all">Tüm Türler</option>
                        <option value="image">Görseller</option>
                        <option value="video">Videolar</option>
                        <option value="audio">Ses Dosyaları</option>
                        <option value="pdf">PDF Belgeleri</option>
                        <option value="file">Diğer Dosyalar</option>
                        <option value="avatar_banner">Avatar &amp; Kapaklar</option>
                        <option value="badge">Özel Rozetler</option>
                    </select>

                    <select
                        className="r2-select"
                        value={sourceFilter}
                        onChange={(e) => { setSourceFilter(e.target.value); setPage(1); }}
                        title="Kaynak"
                    >
                        <option value="all">Tüm Kaynaklar</option>
                        <option value="post">Gönderiler</option>
                        <option value="message">Özel Mesajlar</option>
                        <option value="user">Kullanıcı Profilleri</option>
                        <option value="portal">Portallar</option>
                        <option value="blog">Blog</option>
                        <option value="feedback">Talepler</option>
                        <option value="badge">Rozetler</option>
                    </select>
                </div>

                <div className="r2-toolbar-row">
                    <div className="r2-date-group">
                        <Calendar size={14} style={{ color: 'var(--r2-text-dim)' }} />
                        <span className="r2-date-label">Başlangıç:</span>
                        <input
                            type="date"
                            className="r2-input"
                            value={dateFrom}
                            onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                        />
                        <span className="r2-date-label">Bitiş:</span>
                        <input
                            type="date"
                            className="r2-input"
                            value={dateTo}
                            onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                        />
                    </div>

                    <select
                        className="r2-select"
                        value={sortBy}
                        onChange={(e) => { setSortBy(e.target.value); setPage(1); }}
                        title="Sıralama"
                    >
                        <option value="date_desc">Tarih: Yeni → Eski</option>
                        <option value="date_asc">Tarih: Eski → Yeni</option>
                        <option value="size_desc">Boyut: Büyük → Küçük</option>
                        <option value="size_asc">Boyut: Küçük → Büyük</option>
                    </select>

                    {(statusFilter !== 'all' || categoryFilter !== 'all' || sourceFilter !== 'all' || debouncedSearch || dateFrom || dateTo || relatedGroupFilter) && (
                        <button type="button" className="r2-btn r2-btn-sm" onClick={resetFilters}>
                            <X size={13} /> Filtreleri Sıfırla
                        </button>
                    )}

                    <div className="r2-view-toggle">
                        <button
                            type="button"
                            className={`r2-view-btn ${viewMode === 'grid' ? 'active' : ''}`}
                            onClick={() => setViewMode('grid')}
                            title="Kart Görünümü"
                        >
                            <LayoutGrid size={16} />
                        </button>
                        <button
                            type="button"
                            className={`r2-view-btn ${viewMode === 'list' ? 'active' : ''}`}
                            onClick={() => setViewMode('list')}
                            title="Liste Görünümü"
                        >
                            <List size={16} />
                        </button>
                    </div>
                </div>
            </div>

            {/* Active Related-Group Filter Banner */}
            {relatedGroupFilter && (
                <div className="r2-related-banner">
                    <div className="r2-related-banner-left">
                        <Link2 size={15} />
                        <span>
                            {relatedGroupFilter.startsWith('post:')
                                ? `Aynı gönderiye bağlı tüm medyalar görüntüleniyor (${filteredSummary.count || items.length} dosya)`
                                : `Birbiriyle ilişkili medya grubu görüntüleniyor (${filteredSummary.count || items.length} dosya)`}
                        </span>
                    </div>
                    <button
                        type="button"
                        className="r2-btn r2-btn-sm"
                        onClick={() => { setRelatedGroupFilter(''); setPage(1); }}
                    >
                        <X size={13} /> Tüm Medyalara Dön
                    </button>
                </div>
            )}

            {/* Selection & Bulk Purge Bar */}
            <div className={`r2-selection-bar ${selectedStats.count > 0 ? 'has-selection' : ''}`}>
                <div className="r2-selection-info">
                    {selectedStats.count > 0 ? (
                        <>
                            <AlertTriangle size={16} style={{ color: 'var(--r2-deleted-text)' }} />
                            <span>
                                {selectedStats.count} silinmiş dosya seçildi
                                {selectedStats.bytes > 0 ? ` (${formatBytes(selectedStats.bytes)})` : ''}
                            </span>
                        </>
                    ) : (
                        <span>
                            Filtre sonucu: <strong>{(filteredSummary.count || 0).toLocaleString('tr-TR')} dosya</strong> ({formatBytes(filteredSummary.bytes)}) • Sayfa {pagination.page} / {pagination.totalPages}
                        </span>
                    )}
                </div>

                <div className="r2-selection-actions">
                    {deletedItemsOnPage.length > 0 && (
                        <button
                            type="button"
                            className="r2-btn r2-btn-sm"
                            onClick={selectAllDeletedOnPage}
                        >
                            <CheckSquare size={14} />
                            Bu Sayfadaki Silinmişleri Seç ({deletedItemsOnPage.length})
                        </button>
                    )}
                    {selectedStats.count > 0 && (
                        <>
                            <button
                                type="button"
                                className="r2-btn r2-btn-sm"
                                onClick={clearSelection}
                            >
                                Seçimi Temizle
                            </button>
                            <button
                                type="button"
                                className="r2-btn r2-btn-danger r2-btn-sm"
                                onClick={openConfirmBulkDelete}
                            >
                                <Trash2 size={14} />
                                Seçilenleri R2&apos;den Kalıcı Sil ({selectedStats.count})
                            </button>
                        </>
                    )}
                </div>
            </div>

            {/* Main Content */}
            {loading && !data ? (
                <div className="r2-empty-state">
                    <RefreshCw size={28} className="r2-spin" />
                    <div>Cloudflare R2 depolaması taranıyor ve platform veritabanıyla eşleştiriliyor...</div>
                </div>
            ) : items.length === 0 ? (
                <div className="r2-empty-state">
                    <HardDrive size={30} />
                    <strong>Bu filtrelerle eşleşen R2 medya dosyası bulunamadı.</strong>
                    <span>Arama terimini veya tarih/durum filtrelerini değiştirip tekrar deneyebilirsiniz.</span>
                </div>
            ) : (
                <div className="r2-date-sections">
                    {dateGroups.map((group) => (
                        <section key={group.dateKey} className="r2-date-section">
                            <div className="r2-date-header">
                                <div className="r2-date-title-wrap">
                                    <Calendar size={15} style={{ color: 'var(--r2-text-muted)' }} />
                                    <span className="r2-date-title">{group.title}</span>
                                    <span className="r2-date-meta">
                                        {group.items.length} dosya • {formatBytes(group.totalBytes)}
                                    </span>
                                    {group.deletedCount > 0 && (
                                        <span className="r2-date-deleted-pill">
                                            {group.deletedCount} silinmiş
                                        </span>
                                    )}
                                </div>
                                {group.deletedCount > 0 && (
                                    <button
                                        type="button"
                                        className="r2-btn r2-btn-sm"
                                        onClick={() => selectDeletedInGroup(group.items)}
                                    >
                                        <CheckSquare size={13} />
                                        Bu Gündeki Silinmişleri Seç
                                    </button>
                                )}
                            </div>

                            {viewMode === 'grid' ? (
                                <div className="r2-grid">
                                    {group.items.map((item) => {
                                        const isDeleted = item.status === 'deleted';
                                        const isSelected = selectedKeys.has(item.key);
                                        const resolvedUrl = getImageUrl(item.url);
                                        return (
                                            <article
                                                key={item.key}
                                                className={`r2-card ${isDeleted ? 'is-deleted' : ''} ${isSelected ? 'is-selected' : ''}`}
                                            >
                                                <div
                                                    className="r2-card-thumb"
                                                    onClick={() => openPreviewModal(item)}
                                                >
                                                    <ThumbPreview item={item} />

                                                    <div className="r2-card-top-badges">
                                                        <span className={`r2-status-badge ${isDeleted ? 'deleted' : 'active'}`}>
                                                            {isDeleted ? <Trash2 size={11} /> : <CheckCircle2 size={11} />}
                                                            {isDeleted ? 'SİLİNMİŞ' : 'AKTİF'}
                                                        </span>

                                                        {item.relatedCount > 1 && item.relatedGroupId && (
                                                            <button
                                                                type="button"
                                                                className="r2-related-badge"
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    focusRelatedGroup(item.relatedGroupId);
                                                                }}
                                                                title={`Aynı gönderide / grupta ${item.relatedCount} bağlantılı dosya var — tümünü filtrele`}
                                                            >
                                                                <Link2 size={11} />
                                                                <span>{item.relatedCount} bağlı</span>
                                                            </button>
                                                        )}

                                                        {isDeleted && (
                                                            <button
                                                                type="button"
                                                                className={`r2-checkbox ${isSelected ? 'checked' : ''}`}
                                                                onClick={(e) => {
                                                                    e.stopPropagation();
                                                                    toggleSelectKey(item.key);
                                                                }}
                                                                title={isSelected ? 'Seçimi kaldır' : 'Kalıcı silmek için seç'}
                                                            >
                                                                {isSelected && <Check size={13} />}
                                                            </button>
                                                        )}
                                                    </div>

                                                    <div className="r2-card-bottom-overlay">
                                                        <span className="r2-chip-dark">
                                                            {CATEGORY_LABELS[item.category] || item.category}
                                                        </span>
                                                        <span className="r2-chip-dark">
                                                            {formatBytes(item.size)}
                                                        </span>
                                                    </div>
                                                </div>

                                                <div className="r2-card-body">
                                                    <div className="r2-card-filename" title={item.key}>
                                                        {item.fileName}
                                                    </div>

                                                    <div className="r2-card-meta-list">
                                                        <div className="r2-meta-row" title={`Yüklenme: ${formatDateTime(item.lastModified)}`}>
                                                            <Calendar size={12} />
                                                            <span>Yüklenme: {formatDateTime(item.lastModified)}</span>
                                                        </div>

                                                        {isDeleted && item.deletedAt && (
                                                            <div className="r2-meta-row r2-meta-deleted-row" title={`Silinme: ${formatDateTime(item.deletedAt)}`}>
                                                                <Trash2 size={12} />
                                                                <span>
                                                                    Silinme: {formatDateTime(item.deletedAt)}
                                                                    {item.deletedByUsername ? ` (@${item.deletedByUsername})` : ''}
                                                                </span>
                                                            </div>
                                                        )}

                                                        <div className="r2-meta-row">
                                                            <User size={12} />
                                                            <span>
                                                                {item.ownerUsername ? `@${item.ownerUsername}` : 'Sahip kaydı yok (eski kayıt)'}
                                                            </span>
                                                        </div>

                                                        <div className="r2-meta-row">
                                                            <Globe size={12} />
                                                            <span>
                                                                {item.portalName
                                                                    ? `${SOURCE_LABELS[item.sourceType] || item.sourceType} • ${item.portalName}`
                                                                    : (SOURCE_LABELS[item.sourceType] || item.folder)}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {item.canEditPostDescription ? (
                                                        <button
                                                            type="button"
                                                            className={`r2-snippet r2-snippet-editable ${!item.fullContent ? 'is-empty' : ''}`}
                                                            onClick={() => openPreviewModal(item, { startEdit: true })}
                                                            title={item.fullContent ? 'Gönderi açıklamasını düzenle' : 'Bu gönderiye açıklama ekle'}
                                                        >
                                                            <span className="r2-snippet-text">
                                                                {item.fullContent
                                                                    ? item.fullContent
                                                                    : 'Açıklama yok — eklemek için tıklayın'}
                                                            </span>
                                                            <Pencil size={12} className="r2-snippet-edit-icon" />
                                                        </button>
                                                    ) : (
                                                        item.contextSnippet && (
                                                            <div className="r2-snippet" title={item.contextSnippet}>
                                                                {item.contextSnippet}
                                                            </div>
                                                        )
                                                    )}

                                                    <div className="r2-card-actions">
                                                        <button
                                                            type="button"
                                                            className="r2-btn r2-btn-sm"
                                                            onClick={() => openPreviewModal(item)}
                                                        >
                                                            <Eye size={13} /> İncele
                                                        </button>
                                                        {item.canEditPostDescription && (
                                                            <button
                                                                type="button"
                                                                className="r2-icon-btn"
                                                                onClick={() => openPreviewModal(item, { startEdit: true })}
                                                                title={item.fullContent ? 'Gönderi açıklamasını düzenle' : 'Gönderiye açıklama ekle'}
                                                            >
                                                                <Pencil size={14} />
                                                            </button>
                                                        )}
                                                        <a
                                                            href={resolvedUrl}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="r2-icon-btn"
                                                            title="Yeni sekmede aç"
                                                        >
                                                            <ExternalLink size={14} />
                                                        </a>
                                                        {isDeleted && (
                                                            <button
                                                                type="button"
                                                                className="r2-icon-btn danger"
                                                                onClick={() => openConfirmSingleDelete(item)}
                                                                title="R2'den Kalıcı Sil"
                                                            >
                                                                <Trash2 size={14} />
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>
                                            </article>
                                        );
                                    })}
                                </div>
                            ) : (
                                <div className="r2-list-table-wrap">
                                    <table className="r2-list-table">
                                        <thead>
                                            <tr>
                                                <th style={{ width: '36px' }}>Seç</th>
                                                <th>Dosya</th>
                                                <th>Durum</th>
                                                <th>Tür</th>
                                                <th>Boyut</th>
                                                <th>Sahip &amp; Kaynak</th>
                                                <th>Tarih</th>
                                                <th style={{ textAlign: 'right' }}>İşlem</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {group.items.map((item) => {
                                                const isDeleted = item.status === 'deleted';
                                                const isSelected = selectedKeys.has(item.key);
                                                const resolvedUrl = getImageUrl(item.url);
                                                return (
                                                    <tr
                                                        key={item.key}
                                                        className={`${isDeleted ? 'is-deleted' : ''} ${isSelected ? 'is-selected' : ''}`}
                                                    >
                                                        <td>
                                                            {isDeleted ? (
                                                                <button
                                                                    type="button"
                                                                    className="r2-icon-btn"
                                                                    style={{ width: 26, height: 26 }}
                                                                    onClick={() => toggleSelectKey(item.key)}
                                                                    title={isSelected ? 'Seçimi kaldır' : 'Seç'}
                                                                >
                                                                    {isSelected ? <CheckSquare size={15} color="#ef4444" /> : <Square size={15} />}
                                                                </button>
                                                            ) : (
                                                                <span style={{ color: 'var(--r2-text-dim)' }}>—</span>
                                                            )}
                                                        </td>
                                                        <td>
                                                            <div className="r2-list-filecell">
                                                                <div
                                                                    className="r2-list-thumb"
                                                                    onClick={() => openPreviewModal(item)}
                                                                >
                                                                    {isImageCategory(item) ? (
                                                                        <img src={resolvedUrl} alt="" loading="lazy" />
                                                                    ) : (
                                                                        <CategoryIcon item={item} size={18} />
                                                                    )}
                                                                </div>
                                                                <div className="r2-list-filemeta">
                                                                    <div className="r2-card-filename" title={item.fileName}>
                                                                        {item.fileName}
                                                                    </div>
                                                                    <div className="r2-list-key" title={item.key}>
                                                                        {item.key}
                                                                    </div>
                                                                    {item.relatedCount > 1 && item.relatedGroupId && (
                                                                        <button
                                                                            type="button"
                                                                            className="r2-list-related-link"
                                                                            onClick={() => focusRelatedGroup(item.relatedGroupId)}
                                                                        >
                                                                            <Link2 size={11} /> {item.relatedCount} bağlantılı medya
                                                                        </button>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </td>
                                                        <td>
                                                            <span className={`r2-status-badge ${isDeleted ? 'deleted' : 'active'}`}>
                                                                {isDeleted ? 'SİLİNMİŞ' : 'AKTİF'}
                                                            </span>
                                                        </td>
                                                        <td>{CATEGORY_LABELS[item.category] || item.category}</td>
                                                        <td style={{ whiteSpace: 'nowrap', fontWeight: 600 }}>
                                                            {formatBytes(item.size)}
                                                        </td>
                                                        <td>
                                                            <div style={{ fontWeight: 600 }}>
                                                                {item.ownerUsername ? `@${item.ownerUsername}` : '—'}
                                                            </div>
                                                            <div style={{ fontSize: 11.5, color: 'var(--r2-text-dim)' }}>
                                                                {item.portalName || SOURCE_LABELS[item.sourceType] || item.folder}
                                                            </div>
                                                        </td>
                                                        <td style={{ whiteSpace: 'nowrap' }}>
                                                            <div>{formatDateTime(item.lastModified)}</div>
                                                            {isDeleted && item.deletedAt && (
                                                                <div style={{ fontSize: 11, color: 'var(--r2-deleted-text)' }}>
                                                                    Sil: {formatDateTime(item.deletedAt)}
                                                                </div>
                                                            )}
                                                        </td>
                                                        <td>
                                                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
                                                                <button
                                                                    type="button"
                                                                    className="r2-icon-btn"
                                                                    onClick={() => openPreviewModal(item)}
                                                                    title="Detay & Önizleme"
                                                                >
                                                                    <Eye size={14} />
                                                                </button>
                                                                {item.canEditPostDescription && (
                                                                    <button
                                                                        type="button"
                                                                        className="r2-icon-btn"
                                                                        onClick={() => openPreviewModal(item, { startEdit: true })}
                                                                        title={item.fullContent ? 'Gönderi açıklamasını düzenle' : 'Gönderiye açıklama ekle'}
                                                                    >
                                                                        <Pencil size={14} />
                                                                    </button>
                                                                )}
                                                                <a
                                                                    href={resolvedUrl}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    className="r2-icon-btn"
                                                                    title="Yeni sekmede aç"
                                                                >
                                                                    <ExternalLink size={14} />
                                                                </a>
                                                                {isDeleted && (
                                                                    <button
                                                                        type="button"
                                                                        className="r2-icon-btn danger"
                                                                        onClick={() => openConfirmSingleDelete(item)}
                                                                        title="R2'den Kalıcı Sil"
                                                                    >
                                                                        <Trash2 size={14} />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </section>
                    ))}
                </div>
            )}

            {/* Pagination */}
            {pagination.totalPages > 1 && (
                <div className="r2-pagination">
                    <span className="r2-pagination-info">
                        Toplam {(pagination.totalItems || 0).toLocaleString('tr-TR')} dosyadan{' '}
                        {((pagination.page - 1) * pagination.limit + 1).toLocaleString('tr-TR')} –{' '}
                        {Math.min(pagination.page * pagination.limit, pagination.totalItems).toLocaleString('tr-TR')} arası gösteriliyor
                    </span>
                    <div className="r2-pagination-btns">
                        <button
                            type="button"
                            className="r2-btn r2-btn-sm"
                            disabled={pagination.page <= 1 || loading}
                            onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                            <ChevronLeft size={15} /> Önceki
                        </button>
                        <span style={{ fontSize: 13, fontWeight: 600, padding: '0 6px' }}>
                            {pagination.page} / {pagination.totalPages}
                        </span>
                        <button
                            type="button"
                            className="r2-btn r2-btn-sm"
                            disabled={pagination.page >= pagination.totalPages || loading}
                            onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                        >
                            Sonraki <ChevronRight size={15} />
                        </button>
                    </div>
                </div>
            )}

            {/* File Preview & Full Metadata Modal */}
            {previewItem && createPortal(
                <div className="r2-modal-overlay" onClick={closePreviewModal}>
                    <div className="r2-modal" onClick={(e) => e.stopPropagation()}>
                        <div className="r2-modal-header">
                            <div className="r2-modal-title">
                                <span className={`r2-status-badge ${previewItem.status === 'deleted' ? 'deleted' : 'active'}`}>
                                    {previewItem.status === 'deleted' ? 'SİLİNMİŞ' : 'AKTİF'}
                                </span>
                                <h3 title={previewItem.fileName}>{previewItem.fileName}</h3>
                            </div>
                            <button
                                type="button"
                                className="r2-icon-btn"
                                onClick={closePreviewModal}
                                title="Kapat"
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="r2-modal-body">
                            <div className="r2-preview-stage">
                                {isImageCategory(previewItem) ? (
                                    <img src={getImageUrl(previewItem.url)} alt={previewItem.fileName} />
                                ) : isVideoCategory(previewItem) ? (
                                    <video src={getImageUrl(previewItem.url)} controls playsInline preload="metadata" />
                                ) : isAudioCategory(previewItem) ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 14, width: '100%' }}>
                                        <Volume2 size={44} color="#9ca3af" />
                                        <audio src={getImageUrl(previewItem.url)} controls preload="metadata" />
                                    </div>
                                ) : (
                                    <div className="r2-thumb-placeholder">
                                        <CategoryIcon item={previewItem} size={46} />
                                        <div style={{ fontSize: 13 }}>{previewItem.fileName}</div>
                                        <a
                                            href={getImageUrl(previewItem.url)}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="r2-btn r2-btn-primary r2-btn-sm"
                                            style={{ textDecoration: 'none' }}
                                        >
                                            <ExternalLink size={14} /> Dosyayı Tarayıcıda Aç
                                        </a>
                                    </div>
                                )}
                            </div>

                            <div className="r2-detail-grid">
                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Durum</span>
                                    <span className="r2-detail-val" style={{ color: previewItem.status === 'deleted' ? '#f87171' : '#4ade80' }}>
                                        {previewItem.status === 'deleted'
                                            ? "Platformdan Silinmiş (R2'de Saklı)"
                                            : 'Platformda Aktif Kullanımda'}
                                    </span>
                                </div>

                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Boyut &amp; Tür</span>
                                    <span className="r2-detail-val">
                                        {formatBytes(previewItem.size)} • {CATEGORY_LABELS[previewItem.category] || previewItem.category}
                                        {previewItem.ext ? ` (.${previewItem.ext})` : ''}
                                    </span>
                                </div>

                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Yüklenme Tarihi</span>
                                    <span className="r2-detail-val">{formatDateTime(previewItem.lastModified)}</span>
                                </div>

                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Silinme Bilgisi</span>
                                    <span className="r2-detail-val">
                                        {previewItem.status === 'deleted'
                                            ? (previewItem.deletedAt
                                                ? `${formatDateTime(previewItem.deletedAt)}${previewItem.deletedByUsername ? ` (@${previewItem.deletedByUsername})` : ''}`
                                                : 'Önceden silinmiş (kesin tarih kaydı yok)')
                                            : 'Silinmedi (Aktif)'}
                                    </span>
                                </div>

                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Kullanıcı / Sahip</span>
                                    <span className="r2-detail-val">
                                        {previewItem.ownerUsername ? `@${previewItem.ownerUsername}` : 'Bilinmiyor (Eski kayıt)'}
                                    </span>
                                </div>

                                <div className="r2-detail-item">
                                    <span className="r2-detail-label">Kaynak / Portal</span>
                                    <span className="r2-detail-val">
                                        {SOURCE_LABELS[previewItem.sourceType] || previewItem.sourceType}
                                        {previewItem.portalName ? ` — ${previewItem.portalName}` : ''}
                                    </span>
                                </div>

                                {previewItem.canEditPostDescription ? (
                                    <div className="r2-detail-item full r2-desc-editor-box">
                                        <div className="r2-desc-editor-header">
                                            <div className="r2-desc-editor-title">
                                                <span className="r2-detail-label">Gönderi Açıklaması</span>
                                                {previewItem.relatedCount > 1 && (
                                                    <span className="r2-desc-sync-pill">
                                                        <Link2 size={11} /> {previewItem.relatedCount} bağlı medyaya ortak uygulanır
                                                    </span>
                                                )}
                                            </div>
                                            {!isEditingDescription && (
                                                <button
                                                    type="button"
                                                    className="r2-btn r2-btn-sm r2-btn-primary"
                                                    onClick={() => {
                                                        setDescriptionDraft(previewItem.fullContent || '');
                                                        setIsEditingDescription(true);
                                                    }}
                                                >
                                                    <Pencil size={13} />
                                                    {previewItem.fullContent ? 'Açıklamayı Düzenle' : 'Açıklama Ekle'}
                                                </button>
                                            )}
                                        </div>

                                        {isEditingDescription ? (
                                            <div className="r2-desc-editor-form">
                                                <textarea
                                                    className="r2-desc-textarea"
                                                    rows={4}
                                                    maxLength={10000}
                                                    placeholder="Gönderi açıklamasını yazın..."
                                                    value={descriptionDraft}
                                                    onChange={(e) => setDescriptionDraft(e.target.value)}
                                                    onKeyDown={(e) => {
                                                        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                                                            e.preventDefault();
                                                            handleSavePostDescription();
                                                        }
                                                    }}
                                                    autoFocus
                                                />
                                                <div className="r2-desc-editor-footer">
                                                    <span className="r2-desc-char-count">
                                                        {descriptionDraft.length.toLocaleString('tr-TR')} / 10.000 • Ctrl+Enter ile kaydet
                                                    </span>
                                                    <div className="r2-desc-editor-btns">
                                                        <button
                                                            type="button"
                                                            className="r2-btn r2-btn-sm"
                                                            disabled={savingDescription}
                                                            onClick={() => {
                                                                setIsEditingDescription(false);
                                                                setDescriptionDraft(previewItem.fullContent || '');
                                                            }}
                                                        >
                                                            Vazgeç
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="r2-btn r2-btn-sm r2-btn-primary"
                                                            disabled={savingDescription}
                                                            onClick={handleSavePostDescription}
                                                        >
                                                            {savingDescription ? (
                                                                <>
                                                                    <RefreshCw size={13} className="r2-spin" /> Kaydediliyor...
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <Save size={13} /> Kaydet
                                                                </>
                                                            )}
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className={`r2-desc-readonly ${!previewItem.fullContent ? 'is-empty' : ''}`}>
                                                {previewItem.fullContent || 'Bu gönderide henüz açıklama bulunmuyor.'}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    previewItem.contextSnippet && (
                                        <div className="r2-detail-item full">
                                            <span className="r2-detail-label">İçerik / Bağlam Özeti</span>
                                            <span className="r2-detail-val">{previewItem.contextSnippet}</span>
                                        </div>
                                    )
                                )}

                                {previewItem.relatedCount > 1 && previewItem.relatedGroupId && (
                                    <div className="r2-detail-item full">
                                        <div className="r2-desc-editor-header">
                                            <span className="r2-detail-label" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                                <Layers size={12} /> Aynı Gönderi / İlişkili Medyalar ({previewItem.relatedCount})
                                            </span>
                                            <button
                                                type="button"
                                                className="r2-btn r2-btn-sm"
                                                style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                                                onClick={() => {
                                                    const grp = previewItem.relatedGroupId;
                                                    closePreviewModal();
                                                    focusRelatedGroup(grp);
                                                }}
                                            >
                                                <Link2 size={12} /> Tümünü Listede Filtrele
                                            </button>
                                        </div>
                                        {loadingRelated ? (
                                            <div className="r2-related-loading">
                                                <RefreshCw size={13} className="r2-spin" /> Bağlantılı medyalar yükleniyor...
                                            </div>
                                        ) : (
                                            <div className="r2-related-strip">
                                                {relatedItems.map((rel) => {
                                                    const isCurrent = rel.key === previewItem.key;
                                                    return (
                                                        <button
                                                            key={rel.key}
                                                            type="button"
                                                            className={`r2-related-chip ${isCurrent ? 'is-current' : ''}`}
                                                            onClick={() => openPreviewModal(rel, { startEdit: isEditingDescription })}
                                                            title={rel.key}
                                                        >
                                                            <div className="r2-related-chip-thumb">
                                                                {isImageCategory(rel) ? (
                                                                    <img src={getImageUrl(rel.url)} alt="" loading="lazy" />
                                                                ) : (
                                                                    <CategoryIcon item={rel} size={16} />
                                                                )}
                                                            </div>
                                                            <div className="r2-related-chip-info">
                                                                <span className="r2-related-chip-name">{rel.fileName}</span>
                                                                <span className="r2-related-chip-meta">
                                                                    {formatBytes(rel.size)}
                                                                    {rel.isDerivedVariant ? ' • Varyant' : ''}
                                                                </span>
                                                            </div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className="r2-detail-item full">
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                        <span className="r2-detail-label">Cloudflare R2 Anahtarı (Key)</span>
                                        <button
                                            type="button"
                                            className="r2-btn r2-btn-sm"
                                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                                            onClick={() => handleCopyText(previewItem.key, 'key')}
                                        >
                                            {copiedKey === 'key' ? <Check size={12} /> : <Copy size={12} />}
                                            {copiedKey === 'key' ? 'Kopyalandı' : 'Kopyala'}
                                        </button>
                                    </div>
                                    <span className="r2-detail-val r2-detail-mono">{previewItem.key}</span>
                                </div>
                            </div>
                        </div>

                        <div className="r2-modal-footer">
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                {previewItem.canEditPostDescription && previewItem.postId && (
                                    <a
                                        href={`/post/${previewItem.postId}`}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="r2-btn r2-btn-sm"
                                        style={{ textDecoration: 'none' }}
                                    >
                                        <Link2 size={14} /> Gönderiye Git
                                    </a>
                                )}
                                <a
                                    href={getImageUrl(previewItem.url)}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="r2-btn r2-btn-sm"
                                    style={{ textDecoration: 'none' }}
                                >
                                    <ExternalLink size={14} /> Yeni Sekmede Aç
                                </a>
                                <a
                                    href={getImageUrl(previewItem.url)}
                                    download={previewItem.fileName}
                                    className="r2-btn r2-btn-sm"
                                    style={{ textDecoration: 'none' }}
                                >
                                    <Download size={14} /> İndir
                                </a>
                            </div>

                            {previewItem.status === 'deleted' ? (
                                <button
                                    type="button"
                                    className="r2-btn r2-btn-danger r2-btn-sm"
                                    onClick={() => openConfirmSingleDelete(previewItem)}
                                >
                                    <Trash2 size={14} /> Bu Dosyayı R2&apos;den Kalıcı Sil
                                </button>
                            ) : (
                                <span style={{ fontSize: 12, color: '#4ade80', fontWeight: 600 }}>
                                    Aktif dosya — kazara silinmeye karşı korumalı
                                </span>
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}

            {/* Permanent Delete Confirmation Modal */}
            {confirmDeleteItems && createPortal(
                <div className="r2-modal-overlay" onClick={() => !purging && setConfirmDeleteItems(null)}>
                    <div className="r2-modal r2-modal-sm" onClick={(e) => e.stopPropagation()}>
                        <div className="r2-modal-header">
                            <div className="r2-modal-title">
                                <AlertTriangle size={18} color="#ef4444" />
                                <h3>R2&apos;den Kalıcı Silme Onayı</h3>
                            </div>
                            <button
                                type="button"
                                className="r2-icon-btn"
                                disabled={purging}
                                onClick={() => setConfirmDeleteItems(null)}
                            >
                                <X size={16} />
                            </button>
                        </div>

                        <div className="r2-modal-body">
                            <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
                                Seçilen <strong>{confirmDeleteItems.length} dosya</strong> Cloudflare R2 bulut depolamasından ve veritabanı silinmiş medya arşivinden <strong>kalıcı olarak silinecektir</strong>. Bu işlem geri alınamaz!
                            </p>

                            <div className="r2-confirm-list">
                                {confirmDeleteItems.slice(0, 15).map((it) => (
                                    <div key={it.key} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        • {it.key} {it.size ? `(${formatBytes(it.size)})` : ''}
                                    </div>
                                ))}
                                {confirmDeleteItems.length > 15 && (
                                    <div style={{ opacity: 0.8 }}>
                                        ... ve {confirmDeleteItems.length - 15} dosya daha
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="r2-modal-footer">
                            <button
                                type="button"
                                className="r2-btn r2-btn-sm"
                                disabled={purging}
                                onClick={() => setConfirmDeleteItems(null)}
                            >
                                Vazgeç
                            </button>
                            <button
                                type="button"
                                className="r2-btn r2-btn-danger r2-btn-sm"
                                disabled={purging}
                                onClick={executePermanentDelete}
                            >
                                {purging ? (
                                    <>
                                        <RefreshCw size={14} className="r2-spin" /> Siliniyor...
                                    </>
                                ) : (
                                    <>
                                        <Trash2 size={14} /> Evet, Kalıcı Olarak Sil ({confirmDeleteItems.length})
                                    </>
                                )}
                            </button>
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </div>
    );
};

export default AdminR2MediaExplorer;
