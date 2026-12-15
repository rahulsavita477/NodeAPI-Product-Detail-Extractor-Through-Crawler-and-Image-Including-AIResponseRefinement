import "dotenv/config";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import express from "express";
import cors from "cors";
// import multer from "multer";
import { extractProduct } from "../src/index.js";
import { crawlFlipkart } from "../src/crawlers/flipkart.js";
import { crawlAmazon } from "../src/crawlers/amazon.js";
import { refineJSONUsingAI } from "../src/aiRefine.js";
import { checkDuplicate, imageKey } from "../src/dedupe.js";
import { authenticateInternalRequest } from "../src/middleware/auth.js";
import KnowledgeBase from "../src/knowledge_base/knowledgeBase.js";
import { SellerRagService } from "../src/knowledge_base/regService.js";

const app = express();
app.use(express.json({ limit: '50mb' })); // JSON body limit ko increase karein (jaise 10mb ya 50mb tak)
app.use(express.urlencoded({ limit: '50mb', extended: true }));
app.use(cors());
app.use(express.json());

// 1. Knowledge base load karein
const kb = new KnowledgeBase();
kb.load();

// 2. SellerRagService initialize karein (andar se callGroqWithFallback use karega)
const ragService = new SellerRagService(kb);

// const upload = multer({
//     storage: multer.memoryStorage(),
//     limits: { fileSize: 15 * 1024 * 1024, files: 10 },
// });

// crawler endpoints refine only when explicitly asked (?refine=true)
// function wantsRefine(req) {
//     const v = String(req.query.refine ?? req.body?.refine ?? "false");
//     return v === "true" || v === "1";
// }

// Health check: confirms server is up and whether GROQ_API_KEY is set
app.get("/api/health", authenticateInternalRequest, (_req, res) => {
    res.json({ ok: true, hasKey: Boolean(process.env.GROQ_API_KEY) });
});

// POST /api/extract — JSON body with one or more base64 "images"
app.post("/api/extract", authenticateInternalRequest, async (req, res) => {

    // 1. Check karein ki req.body.images array hai ya single string, use array mein convert karein
    let rawImages = req.body.images;
    if (!rawImages) {
        return res.status(400).json({ error: "Upload at least one image (field name 'images')." });
    }
    if (!Array.isArray(rawImages)) {
        rawImages = [rawImages]; // Agar single string bheji hai toh array bana dein
    }

    if (rawImages.length === 0) {
        return res.status(400).json({ error: "Upload at least one image." });
    }

    let dir;
    try {
        // 2. Base64 strings ko Buffers mein convert karke files array mock karein
        const files = rawImages.map((imgStr, i) => {
            // Agar data URL format hai (jaise "data:image/jpeg;base64,/9j/4AAQ..."), toh prefix hata dein
            let base64Data = imgStr;
            let extension = "jpg"; // default extension

            if (typeof imgStr === 'string' && imgStr.includes('base64,')) {
                const matches = imgStr.match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
                if (matches) {
                    extension = matches[1].replace('jpeg', 'jpg');
                    base64Data = matches[2];
                } else {
                    base64Data = imgStr.split(',')[1] || imgStr;
                }
            }

            const buffer = Buffer.from(base64Data, 'base64');
            return {
                buffer: buffer,
                originalname: `image-${i + 1}.${extension}`
            };
        });

        dir = await mkdtemp(path.join(tmpdir(), "pe-"));
        const paths = await Promise.all(
            files.map(async (f, i) => {
                const safe = `${i}-${(f.originalname || "image").replace(/[^\w.\-]/g, "_")}`;
                const p = path.join(dir, safe);
                await writeFile(p, f.buffer);
                return p;
            })
        );

        // Dedupe on the image bytes (stable)
        const dup = checkDuplicate(imageKey(files.map((f) => f.buffer)));

        // Single Groq vision call
        const product = await extractProduct(paths, {
            model: req.body?.model || undefined,
        });

        product.isDuplicate = dup;
        res.json(product);

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message || "Extraction failed" });

    } finally {
        if (dir) await rm(dir, { recursive: true, force: true }).catch(() => { });
    }
});

// POST /api/flipkart  — JSON body { url }   (add ?refine=true for the unified format)
app.post("/api/flipkart", authenticateInternalRequest, async (req, res) => {

    const url = req.body.url;

    try {

        // Dedupe on the URL (stable), not the AI/crawler output (varies per call).
        const dup = checkDuplicate(url);
        let product = await crawlFlipkart(url);
        product.isDuplicate = dup;

        res.json(product);

    } catch (err) {

        console.error(err);
        res.status(500).json({ error: err.message || "Flipkart crawl failed" });
    }
});

app.post("/api/amazon", authenticateInternalRequest, async (req, res) => {

    const url = req.body?.url;

    try {
        const dup = checkDuplicate(url);
        let product = await crawlAmazon(url);
        product.isDuplicate = dup;
        res.json(product);

    } catch (err) {
        console.error(err);
        res.status(500).json({ error: err.message || "Amazon crawl failed" });
    }
});

// POST /api/flipkart  — JSON body { url }   (add ?refine=true for the unified format)
app.post("/api/refineProductData", authenticateInternalRequest, async (req, res) => {

    const productJSONData = req.body.productData;
    const category = req.body.category;
    const brand = req.body.brand;
    const attributes = req.body.attributes;

    try {

        let product = {};
        product.productJSON = productJSONData;
        product.category = category;
        product.brand = brand;
        product.attributes = attributes;
        // console.log(product); return;
        let aiResponse = await refineJSONUsingAI(product);

        res.json(aiResponse);

    } catch (err) {

        console.error(err);
        res.status(500).json({ error: err.message || "Flipkart crawl failed" });
    }
});

// Main Seller Assistant RAG API endpoint
app.post("/api/seller-assistant", async (req, res) => {
    try {
        const rawMessage = req.body?.message;
        const pageContext =
            typeof req.body?.pageContext === "string"
                ? req.body.pageContext
                : "general";

        if (typeof rawMessage !== "string" || !rawMessage.trim()) {
            return res.status(400).json({ error: "message is required" });
        }

        const message = rawMessage.trim().slice(0, 600);

        // ragService.ask() ke andar KB retrieval + callGroqWithFallback() call hota hai
        const result = await ragService.ask({
            message,
            pageContext,
        });

        return res.json(result);
    } catch (err) {
        console.error("Seller assistant API error:", err);
        return res.status(500).json({
            error: "Assistant temporarily unavailable",
            supportEmail: "support@roposhop.in",
        });
    }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log(`API listening on http://localhost:${PORT}`);
    if (!process.env.GROQ_API_KEY) {
        console.warn("Failed To Connect");
    }
});