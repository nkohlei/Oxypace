import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { getInternalOxypaceRoute, notifyBeforeChatNavigation } from './chatReturnContext';

/**
 * Checks if a given URL is an internal EVENT HORIZON blog link.
 */
const isEventHorizonUrl = (url) => {
    if (!url) return false;
    try {
        const lower = url.toLowerCase();
        return lower.includes('oxypace.com.tr/blog') || lower.startsWith('/blog');
    } catch (_) {
        return false;
    }
};

/**
 * Extracts internal blog relative path from a URL.
 */
const getInternalBlogPath = (url) => {
    if (!url) return null;
    try {
        if (url.startsWith('/blog')) return url;
        if (url.includes('oxypace.com.tr/blog')) {
            const pathIndex = url.indexOf('/blog');
            return url.substring(pathIndex);
        }
        return null;
    } catch (_) {
        return null;
    }
};

const BOLD_SEGMENT_REGEX = /(\*\*[^*\n]+?\*\*)/g;

/**
 * Renders inline **bold** segments (used for bot post titles) while keeping
 * regular descriptions in normal font weight.
 */
const renderBoldSegments = (text, keyPrefix) => {
    if (!text || !text.includes('**')) return text;
    const chunks = text.split(BOLD_SEGMENT_REGEX);
    return chunks.map((chunk, idx) => {
        if (chunk.length > 4 && chunk.startsWith('**') && chunk.endsWith('**')) {
            return (
                <strong key={`${keyPrefix}-b-${idx}`} className="post-bold-title">
                    {chunk.slice(2, -2)}
                </strong>
            );
        }
        return chunk;
    });
};

/**
 * Converts URLs in text to clickable links and renders **bold** titles.
 * Returns an array of React elements (strings, <strong>, and <a> tags).
 */
export const linkifyText = (text, urlToHide = null) => {
    if (!text || typeof text !== 'string') return text;

    // Regex to match URLs (http, https, or starting with www.)
    const urlRegex = /((?:https?:\/\/|www\.)[^\s]+)/gi;

    const parts = text.split(urlRegex);

    return parts.map((part, index) => {
        if (urlRegex.test(part)) {
            // If this URL is the one we want to hide, return null
            if (urlToHide && part.trim().replace(/[.,!?;:]+$/, '') === urlToHide.replace(/[.,!?;:]+$/, '')) {
                return null;
            }
            // Reset regex lastIndex
            urlRegex.lastIndex = 0;
            const href = part.toLowerCase().startsWith('www.') ? `http://${part}` : part;
            const internalRoute = getInternalOxypaceRoute(href);
            const isInternalSpaRoute = Boolean(internalRoute && !internalRoute.startsWith('/blog'));

            return (
                <a
                    key={index}
                    href={isInternalSpaRoute ? internalRoute : href}
                    target={isInternalSpaRoute ? undefined : '_blank'}
                    rel={isInternalSpaRoute ? undefined : 'noopener noreferrer'}
                    className="linkified-url"
                    onClick={async (e) => {
                        e.stopPropagation();
                        if (isInternalSpaRoute && typeof window !== 'undefined' && window.__oxypaceNavigate) {
                            e.preventDefault();
                            notifyBeforeChatNavigation('in_app_link');
                            window.__oxypaceNavigate(internalRoute);
                            return;
                        }
                        notifyBeforeChatNavigation('external_app');
                        if (Capacitor.isNativePlatform()) {
                            e.preventDefault();
                            try {
                                const fullUrl = href.startsWith('http') ? href : `https://${href}`;
                                await Browser.open({
                                    url: fullUrl,
                                    toolbarColor: '#060913',
                                    presentationStyle: 'fullscreen'
                                });
                            } catch (err) {
                                window.open(href, '_system');
                            }
                        }
                    }}
                >
                    {part.length > 50 ? part.substring(0, 50) + '...' : part}
                </a>
            );
        }
        return <span key={`seg-${index}`}>{renderBoldSegments(part, `seg-${index}`)}</span>;
    });
};

/**
 * Truncates text while preserving full URLs and clean **bold** title rendering.
 * Returns an object: { elements: ReactNode[], isTruncated: boolean }
 */
export const truncateAndLinkifyText = (text, maxLength, urlToHide = null) => {
    if (!text || typeof text !== 'string') {
        return { elements: text, isTruncated: false };
    }

    // Clean the urlToHide to match our internal URL extraction
    const cleanUrlToHide = urlToHide ? urlToHide.trim() : null;
    const visibleLength = text.replace(/\*\*([^*\n]+?)\*\*/g, '$1').length;

    if (visibleLength <= maxLength) {
        return { elements: linkifyText(text, cleanUrlToHide), isTruncated: false };
    }

    const urlRegex = /((?:https?:\/\/|www\.)[^\s]+)/gi;
    const parts = text.split(urlRegex);

    let currentLength = 0;
    const elements = [];
    let isTruncated = false;

    for (let i = 0; i < parts.length; i++) {
        const part = parts[i];

        if (urlRegex.test(part)) {
            urlRegex.lastIndex = 0;
            if (cleanUrlToHide && part.trim().replace(/[.,!?;:]+$/, '') === cleanUrlToHide.replace(/[.,!?;:]+$/, '')) {
                continue;
            }
            const href = part.toLowerCase().startsWith('www.') ? `http://${part}` : part;
            const internalBlogPath = getInternalBlogPath(href);
            const internalRoute = getInternalOxypaceRoute(href);
            const isInternalSpaRoute = Boolean(internalRoute && !internalRoute.startsWith('/blog'));
            elements.push(
                <a
                    key={`url-${i}`}
                    href={isInternalSpaRoute ? internalRoute : href}
                    target={isInternalSpaRoute ? undefined : (internalBlogPath && Capacitor.isNativePlatform() ? '_self' : '_blank')}
                    rel={isInternalSpaRoute ? undefined : 'noopener noreferrer'}
                    className="linkified-url"
                    onClick={async (e) => {
                        e.stopPropagation();
                        if (isInternalSpaRoute && typeof window !== 'undefined' && window.__oxypaceNavigate) {
                            e.preventDefault();
                            notifyBeforeChatNavigation('in_app_link');
                            window.__oxypaceNavigate(internalRoute);
                            return;
                        }
                        if (internalBlogPath && Capacitor.isNativePlatform()) {
                            e.preventDefault();
                            notifyBeforeChatNavigation('external_app');
                            window.location.href = internalBlogPath;
                        } else if (Capacitor.isNativePlatform()) {
                            e.preventDefault();
                            notifyBeforeChatNavigation('external_app');
                            try {
                                const fullUrl = href.startsWith('http') ? href : `https://${href}`;
                                await Browser.open({
                                    url: fullUrl,
                                    toolbarColor: '#060913',
                                    presentationStyle: 'fullscreen'
                                });
                            } catch (_) {
                                window.open(href, '_system');
                            }
                        } else {
                            notifyBeforeChatNavigation('external_app');
                        }
                    }}
                >
                    {part.length > 50 ? part.substring(0, 50) + '...' : part}
                </a>
            );
            currentLength += part.length;

            if (currentLength >= maxLength && i < parts.length - 1 && parts.slice(i + 1).some(p => p.trim().length > 0)) {
                isTruncated = true;
                elements.push('...');
                break;
            }
        } else {
            const subParts = part.split(BOLD_SEGMENT_REGEX);
            let stopped = false;

            for (let j = 0; j < subParts.length; j++) {
                const sub = subParts[j];
                if (!sub) continue;

                const isBold = sub.length > 4 && sub.startsWith('**') && sub.endsWith('**');
                const plain = isBold ? sub.slice(2, -2) : sub;

                if (currentLength + plain.length > maxLength) {
                    const remaining = Math.max(0, maxLength - currentLength);
                    let truncatedText = plain.substring(0, remaining);
                    const lastSpace = truncatedText.lastIndexOf(' ');
                    if (lastSpace > 0 && remaining > 20) {
                        truncatedText = truncatedText.substring(0, lastSpace);
                    }
                    if (isBold) {
                        elements.push(
                            <strong key={`bold-${i}-${j}`} className="post-bold-title">
                                {truncatedText}...
                            </strong>
                        );
                    } else {
                        elements.push(<span key={`text-${i}-${j}`}>{truncatedText}...</span>);
                    }
                    isTruncated = true;
                    stopped = true;
                    break;
                } else {
                    if (isBold) {
                        elements.push(
                            <strong key={`bold-${i}-${j}`} className="post-bold-title">
                                {plain}
                            </strong>
                        );
                    } else {
                        elements.push(<span key={`text-${i}-${j}`}>{plain}</span>);
                    }
                    currentLength += plain.length;
                }
            }

            if (stopped) break;
        }
    }

    return { elements, isTruncated };
};

/**
 * Extracts the first URL from a text string, cleaning it of trailing punctuation.
 */
export const extractFirstUrl = (text) => {
    if (!text || typeof text !== 'string') return null;
    const urlRegex = /((?:https?:\/\/|www\.)[^\s]+)/gi;
    const match = text.match(urlRegex);
    if (!match) return null;

    let url = match[0];
    // Strip trailing punctuation that might be included by the regex but aren't part of the URL
    // (e.g., commas, periods at the end of a sentence)
    url = url.replace(/[.,!?;:]+$/, '');
    
    return url;
};
