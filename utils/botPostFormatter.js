// Clean formatter for automated & manual bot posts:
// - Bold title (**Title**)
// - Normal-weight description
// - Zero emojis or decorative symbols (preserves URLs intact)

const URL_SPLIT_REGEX = /(https?:\/\/[^\s]+)/gi;
const EMOJI_AND_SYMBOL_REGEX = /[\u{1F1E6}-\u{1F1FF}\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF\u2300-\u23FF\u25A0-\u25FF\u2190-\u21FF\uFE0E\uFE0F\u200D\u20E3]|\p{Extended_Pictographic}/gu;

export function stripEmojisAndSymbols(text = '') {
    if (!text || typeof text !== 'string') return '';
    const parts = text.split(URL_SPLIT_REGEX);
    return parts
        .map((part) => {
            if (/^https?:\/\//i.test(part)) return part;
            return part
                .replace(EMOJI_AND_SYMBOL_REGEX, '')
                .replace(/[ \t]{2,}/g, ' ');
        })
        .join('')
        .trim();
}

function cleanSingleLine(text = '') {
    return stripEmojisAndSymbols(text)
        .replace(/\*\*/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function cleanParagraph(text = '') {
    return stripEmojisAndSymbols(text)
        .replace(/\*\*/g, '')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

export function formatBotPostContent({ title = '', description = '', link = '', includeSourceLink = true } = {}) {
    const cleanTitle = cleanSingleLine(title);
    const cleanDesc = cleanParagraph(description);
    const cleanLink = typeof link === 'string' ? link.trim() : '';

    const sections = [];
    if (cleanTitle) {
        sections.push(`**${cleanTitle}**`);
    }
    if (cleanDesc) {
        sections.push(cleanDesc);
    }
    if (includeSourceLink && cleanLink) {
        sections.push(`Tamamını Oku: ${cleanLink}`);
    }

    return sections.join('\n\n');
}

/**
 * Normalizes an existing bot post content string:
 * - Removes emojis & decorative symbols (e.g. 📢, 📝, 🔗, 🚀, 🏆, etc.)
 * - Ensures the title (first paragraph) is wrapped in **bold**
 * - Ensures description paragraphs are plain normal font (no bold markers)
 * - Preserves all URLs untouched
 */
export function normalizeExistingBotPostContent(rawContent = '') {
    if (!rawContent || typeof rawContent !== 'string') return rawContent;

    const rawParagraphs = rawContent
        .replace(/\r\n/g, '\n')
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);

    if (rawParagraphs.length === 0) return '';

    const normalizedParagraphs = [];

    for (let i = 0; i < rawParagraphs.length; i++) {
        const para = rawParagraphs[i];
        const isLinkLine = /^(?:[^\w\n]*\s*)?Tamamını Oku\s*:/i.test(para) || /^https?:\/\/\S+$/i.test(para);

        if (isLinkLine) {
            const cleanedLinkPara = stripEmojisAndSymbols(para)
                .replace(/\*\*/g, '')
                .replace(/^[:\-–—•·\s]+/, '')
                .replace(/\s+/g, ' ')
                .trim();
            if (cleanedLinkPara) normalizedParagraphs.push(cleanedLinkPara);
            continue;
        }

        if (i === 0) {
            const titleText = cleanSingleLine(para);
            if (titleText) {
                normalizedParagraphs.push(`**${titleText}**`);
            }
        } else {
            const descText = cleanParagraph(para);
            if (descText) {
                normalizedParagraphs.push(descText);
            }
        }
    }

    return normalizedParagraphs.join('\n\n');
}

export default {
    stripEmojisAndSymbols,
    formatBotPostContent,
    normalizeExistingBotPostContent,
};
