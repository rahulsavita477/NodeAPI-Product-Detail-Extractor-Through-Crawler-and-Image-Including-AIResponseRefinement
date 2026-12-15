import { callGroqWithFallback } from "../../src/groqAI.js";

export class SellerRagService {
    constructor(kb, options = {}) {
        this.kb = kb;
        this.options = options;
    }

    // resolveActionLink(pageContext) {
    //     switch (pageContext) {
    //         case "catalog_link":
    //             return { label: "Open Catalog Linking", url: "/catalog" };
    //         case "request_product":
    //             return { label: "Open Request Product", url: "/request-product" };
    //         case "shop_settings":
    //             return { label: "Open Shop Settings", url: "/settings" };
    //         default:
    //             return { label: "Go to Seller Portal", url: "/dashboard" };
    //     }
    // }

    async ask({ message, pageContext = "general" }) {
        const matches = this.kb.search(message, 3);
        const bestScore = matches[0] ? matches[0].score : 0;

        if (matches.length === 0 || bestScore === 0) {
            return {
                answer:
                    "Is sawal ki confirmed jaankari mere help docs mein nahi mil paayi. Kripya support@roposhop.com par apni store/product details ke saath sampark karein.",
                sources: ["support-policies.md"],
                quickReplies: [],
                // actionLink: this.resolveActionLink(pageContext),
            };
        }

        const contextBlock = matches
            .map((m, i) => `[Context ${i + 1} | ${m.title} (${m.fileName})]\n${m.text}`)
            .join("\n\n");

        const messages = [
            {
                role: "system",
                content: [
                    "Aap ROPOshop Seller Assistant hain.",
                    "Sirf CONTEXT mein di gayi jaankari ke aadhar par hi jawab dein. Apni taraf se koi naya rule, fee, ya policy na jodein.",
                    "Jawab short, clear, aur simple Hinglish/Hindi mein dein.",
                    "Agar context mein exact jawab na ho toh saaf kahein ki jaankari available nahi hai aur support@roposhop.com batayein.",
                    "Saath mein 'quickReplies' mein sirf usi CONTEXT ke topics se jude next-step sawal dein (agar koi relevant sawal na bane toh empty array [] dein).",
                    "Response sirf valid JSON format mein dein (bina markdown code fences ke): {\"answer\": \"...\", \"quickReplies\": [\"...\"]}",
                ].join("\n"),
            },
            {
                role: "user",
                content: `Page Context: ${pageContext}\nQuestion: ${message}\n\nCONTEXT:\n${contextBlock}`,
            },
        ];

        const { content, model } = await callGroqWithFallback(messages, {
            apiKey: this.options.apiKey,
            model: this.options.model,
            temperature: this.options.temperature ?? 0.2,
            max_tokens: this.options.max_tokens ?? 700,
        });

        const parsed = this.parseAssistantResponse(content);

        return {
            answer: parsed.answer,
            modelUsed: model,
            sources: Array.from(new Set(matches.map((m) => m.fileName))),
            quickReplies: parsed.quickReplies,
            // actionLink: this.resolveActionLink(pageContext),
        };
    }

    parseAssistantResponse(rawContent) {
        const fallbackAnswer =
            "Abhi jawab nahi mil pa raha hai. Kripya support@roposhop.com par sampark karein.";

        if (!rawContent?.trim()) {
            return { answer: fallbackAnswer, quickReplies: [] };
        }

        const cleaned = rawContent
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/i, "")
            .replace(/\s*```$/i, "")
            .trim();

        try {
            const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
            const data = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);

            const answer =
                typeof data.answer === "string" && data.answer.trim()
                    ? data.answer.trim()
                    : fallbackAnswer;

            const quickReplies = Array.isArray(data.quickReplies)
                ? data.quickReplies.map((q) => String(q || "").trim()).filter(Boolean)
                : [];

            return { answer, quickReplies };
        } catch {
            return {
                answer: cleaned || fallbackAnswer,
                quickReplies: [],
            };
        }
    }
}