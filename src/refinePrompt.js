// Single source of truth for the output format + transform rules.
// Used by BOTH the image extractor (one vision call) and the crawler refine
// (one text call), so every source returns the exact same shape.

export const TARGET_FORMAT = `{
    "title": "",
    "description": "",
    "inTheBox": "",
    "category": "",
    "brand": "",
    "unfilled_attributes": [],
    "found_attributes": [],
    "ambiguous_attributes": [],
    "new_attributes": [],
    "features": []
}`;
export const REFINE_RULES = `Instructions:
    - Extract title, brand, category, description, inTheBox, up to 4 distinct features, and specifications that matter to a buyer.
    - Read every spec section/group and every item in nested lists, flat lists, or key-value objects. Do not stop after finding a few matches.
    - Use only evidence present in the raw input. Do not use outside knowledge or infer missing product specifications from the model name.
    - Keep scraped_name as the exact source attribute label. Do not replace it with a rewritten label.
    - In 'new_attributes', include only important, buyer-relevant specifications or attributes that have no matching mapped attribute.
    - Use the product category and source context to decide importance. Common examples include performance, capacity, size, dimensions, compatibility, connectivity, materials, model number, warranty, power, safety, and included-item details.
    - Do not include generic marketing claims, slogans, sales copy, store/legal notices, ratings, review counts, stock-status text, or delivery and payment details as attributes.
    - Preserve each source label and value as provided, including units. Remove only exact duplicate label-and-value pairs; do not merge distinct specs or values.
    - Keep descriptive fields concise so the complete attribute arrays fit in the response. Never shorten, cap, or drop attribute arrays to save space.
    - Compare all relevant values in the raw input, including product fields and nested productJSON fields, with the system mapping in the raw input's 'attributes' key (Format: { "att_id": "att_name" }).
    - Return only valid JSON matching TARGET_FORMAT. Do not add keys, comments, explanations, or markdown.

Exhaustive attribute classification rules:
    - Process every entry in 'attributes' exactly once. Each mapped att_id must appear in exactly one of 'found_attributes', 'ambiguous_attributes', or 'unfilled_attributes'. Do not omit, duplicate, invent, or change mapped IDs or names.
    - 'found_attributes': Use when raw input explicitly provides a value that clearly matches the mapped attribute, including an obvious synonym. Use the exact mapped att_id and att_name, the original scraped label, and the source value.
    - 'ambiguous_attributes': Use only when a source value is relevant but its match to a mapped attribute is genuinely uncertain or conflicting. Do not use this group for clear matches.
    - 'unfilled_attributes': Use when no value for that mapped attribute is present in the raw input. Set scraped_name and att_value to "" exactly; never predict or derive a missing value.
    - A spec assigned to a mapped attribute must not also appear in 'new_attributes'.
    - For unmatched source specs, add only important buyer-relevant attributes to 'new_attributes'; omit low-value, duplicate, or purely marketing text.
    - 'new_attributes' must contain only original source labels and values in the shape { "scraped_name": "<original source label>", "att_value": "<source value>" }. Do not rewrite labels or invent values.
    - If 'attributes' is absent or empty, return empty mapped-attribute arrays and put only important buyer-relevant source specs in 'new_attributes'.

Output item shapes:
    - found_attributes and ambiguous_attributes items: { "att_id": <mapped ID>, "att_name": "<mapped name>", "scraped_name": "<original source label>", "att_value": "<source value>" }.
    - unfilled_attributes items: { "att_id": <mapped ID>, "att_name": "<mapped name>", "scraped_name": "", "att_value": "" }.
    - new_attributes items: { "scraped_name": "<original source label>", "att_value": "<source value>" }.
    - If no items belong in a group, return [] for that group.`;

// System prompt for the IMAGE extractor: one vision call that returns the
// target format directly (no separate refine step).
export const IMAGE_SYSTEM_PROMPT = `You are an expert e-commerce product data extractor.
You will be given one or more images of a single product (product photos, the
box/packaging, a barcode label, a spec sheet, and/or an invoice or receipt).
Study ALL the images together and return ONE JSON object in the EXACT format below.

${TARGET_FORMAT}

${REFINE_RULES}`;

// Prompt for refining an already-scraped raw product JSON (crawler data).
export function buildRefinePrompt(rawJson) {
	return `You are a strict JSON transformer. 
    Take ONLY the current raw JSON input and ignore any previous product context. 
    Return a refined JSON object in the exact format below:

    ${TARGET_FORMAT}

    ${REFINE_RULES}

    Raw JSON Input:
    ${JSON.stringify(rawJson)}`;
}