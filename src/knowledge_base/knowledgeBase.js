import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve, join } from "node:path";

function tokenize(input) {
    return String(input || "")
        .toLowerCase()
        .replace(/[^a-z0-9\u0900-\u097f\s]/g, " ")
        .split(/\s+/)
        .filter((w) => w.length > 1);
}

function chunkMarkdown(content, chunkSize = 420, overlap = 70) {
    const clean = String(content || "").replaceAll("\r\n", "\n").trim();
    if (!clean) return [];
    if (clean.length <= chunkSize) return [clean];

    const chunks = [];
    let start = 0;

    while (start < clean.length) {
        const end = Math.min(start + chunkSize, clean.length);
        chunks.push(clean.slice(start, end));
        if (end === clean.length) break;
        start = Math.max(0, end - overlap);
    }

    return chunks;
}

class KnowledgeBase {
    constructor(kbDir = process.env.KNOWLEDGE_DIR
        ? resolve(process.env.KNOWLEDGE_DIR)
        : resolve(process.cwd(), "knowledge_base_source")) {
        this.kbDir = resolve(kbDir);
        this.chunks = [];
    }

    load() {
        if (!existsSync(this.kbDir)) {
            this.chunks = [];
            console.warn(
                `Knowledge directory not found: ${this.kbDir}. ` +
                "Add Markdown .md files there to enable RAG document matching."
            );
            return 0;
        }

        const files = readdirSync(this.kbDir)
            .filter((f) => f.endsWith(".md"))
            .sort();

        const built = [];

        for (const file of files) {
            const fullPath = join(this.kbDir, file);
            const raw = readFileSync(fullPath, "utf-8");
            const headingMatch = raw.match(/^#\s+(.+)$/m);
            const title = headingMatch ? headingMatch[1].trim() : file;

            const pieces = chunkMarkdown(raw);
            pieces.forEach((piece, idx) => {
                built.push({
                    chunkId: `${file}#${idx}`,
                    fileName: file,
                    title,
                    text: piece,
                    tokens: tokenize(piece),
                });
            });
        }

        this.chunks = built;
        return built.length;
    }

    search(query, topK = 3) {
        const qTokens = tokenize(query);
        if (qTokens.length === 0 || this.chunks.length === 0) return [];

        const qSet = new Set(qTokens);

        return this.chunks
            .map((chunk) => {
                const chunkSet = new Set(chunk.tokens);
                let overlapCount = 0;
                for (const t of qSet) {
                    if (chunkSet.has(t)) overlapCount++;
                }
                const score = overlapCount / Math.sqrt(qSet.size * Math.max(1, chunkSet.size));
                return { ...chunk, score };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, topK);
    }
}

export default KnowledgeBase;