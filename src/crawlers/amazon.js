import { chromium } from 'playwright';
import { addWarnings } from "./warnings.js";

export async function scrapeProduct(url) {
    let browser;

    try {
        browser = await chromium.launch({ args: ['--no-sandbox', '--disable-setuid-sandbox'] });
        const context = await browser.newContext({
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36'
        });
        const page = await context.newPage();

        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await page.waitForTimeout(1500);

        // Amazon may first show a landing interstitial; continue once, then retry the product URL.
        const continueShopping = page.getByText('Continue shopping', { exact: true });
        if (!(await page.locator('#productTitle').count()) && await continueShopping.count()) {
            await continueShopping.first().click();
            await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForTimeout(2000);
        }
        await page.waitForSelector('#productTitle', { timeout: 15000 }).catch(() => { });

        const productData = await page.evaluate(() => {
            const title = document.querySelector('#productTitle')?.innerText.trim() ||
                document.querySelector('meta[property="og:title"]')?.content?.trim() || '';
            const priceNode = document.querySelector(
                '#corePriceDisplay_desktop_feature_div .a-price .a-offscreen, ' +
                '#apex_desktop .a-price .a-offscreen, #priceblock_dealprice, ' +
                '#priceblock_ourprice, .a-price .a-offscreen'
            );
            const wholePrice = document.querySelector(
                '#corePriceDisplay_desktop_feature_div .a-price-whole, #apex_desktop .a-price-whole, .a-price-whole'
            )?.innerText.trim().replace(/\.$/, '');
            const priceFraction = document.querySelector(
                '#corePriceDisplay_desktop_feature_div .a-price-fraction, #apex_desktop .a-price-fraction, .a-price-fraction'
            )?.innerText.trim();
            const priceSymbol = document.querySelector(
                '#corePriceDisplay_desktop_feature_div .a-price-symbol, #apex_desktop .a-price-symbol, .a-price-symbol'
            )?.innerText.trim() || '₹';
            const price = (priceNode?.innerText.trim() ||
                (wholePrice ? `${priceSymbol}${wholePrice}${priceFraction && priceFraction !== '00' ? `.${priceFraction}` : ''}` : ''))
                .replace(/\s+/g, ' ')
                .replace(/\.00$/, '');

            // ✅ Description from feature bullets
            const featureBullets = Array.from(document.querySelectorAll('#feature-bullets li'))
                .map(li => li.innerText.trim())
                .filter(text => text && !/^(?:\u200e|\u200f|[•·]\s*)+$/.test(text));
            const description = featureBullets.join(" ") ||
                document.querySelector('#productDescription')?.innerText.trim() ||
                document.querySelector('meta[name="description"]')?.content?.trim() || '';

            // ✅ InTheBox (Amazon mein "Included Components" hota hai)
            let inTheBox = "";
            const includedRow = Array.from(document.querySelectorAll(
                '#detailBullets_feature_div li, #productDetails_feature_div tr, #prodDetails tr'
            ))
                .find(li => /Included Components/i.test(li.innerText));
            if (includedRow) {
                inTheBox = includedRow.innerText.replace(/Included Components[:\s]*/i, "").trim();
            }

            // ✅ Brand
            let brand = document.querySelector('#bylineInfo')?.innerText.trim() || "";
            brand = brand.replace(/^Brand:\s*/i, "").trim();
            brand = brand.replace(/^Visit the\s+/i, '').replace(/\s+Store$/i, '').trim();

            // ✅ Category (Amazon breadcrumb)
            const category = Array.from(document.querySelectorAll(
                '#wayfinding-breadcrumbs_container li a, #wayfinding-breadcrumbs_feature_div li a, .a-breadcrumb li a'
            ))
                .map(a => a.innerText.trim())
                .filter(Boolean)
                .join(" > ") || "";

            // ✅ Features (short bullet points)
            const features = Array.from(document.querySelectorAll('#feature-bullets li'))
                .map(li => li.innerText.trim())
                .filter(Boolean);

            // ✅ Specs
            const specsArray = [];
            const specElements = document.querySelectorAll(
                '#productDetails_feature_div table tr, #prodDetails table tr, ' +
                '#technicalSpecifications_section_1 tr, #productOverview_feature_div table tr'
            );
            specElements.forEach(row => {
                const key = row.querySelector('th, .a-span3, .a-text-bold')?.innerText.trim();
                const val = row.querySelector('.a-span9, .prodDetAttrValue, td:last-child')?.innerText.trim();
                if (key && val) {
                    specsArray.push({ attribute: key, value: val });
                }
            });

            // ✅ Images & Videos
            const images = [];
            const videos = [];
            document.querySelectorAll('#altImages img, .imgTagWrapper img').forEach(img => {
                let src = img.dataset.oldHires || img.getAttribute('src');
                if (src?.startsWith('http')) {
                    if (src.includes('play-icon-overlay')) {
                        let thumb = src.replace(/._SX\d+_|._SY\d+_|._SS\d+_|._US\d+_|._SL\d+_/g, '');
                        if (!thumb.includes('_SL1500_')) thumb = thumb.replace('.jpg', '._SL1500_.jpg');
                        videos.push({ thumbnail: thumb, url: null });
                    } else {
                        let thumb = src;
                        // let large = src.replace(/._SX\d+_|._SY\d+_|._SS\d+_|._US\d+_|._SL\d+_/g, '');
                        // if (!large.includes('_SL1500_')) large = large.replace('.jpg', '._SL1500_.jpg');
                        let large = src.replace(/\._.*_\./g, '.');
                        images.push({ thumbnail: thumb, url: large });
                    }
                }
            });

            // ✅ Video URL from scripts
            const scripts = Array.from(document.querySelectorAll('script')).map(s => s.textContent);
            let videoUrl = null;
            scripts.forEach(text => {
                if (text?.includes('videoUrl')) {
                    const match = new RegExp(/"videoUrl"\s*:\s*"([^"]+)"/).exec(text);
                    if (match) {
                        videoUrl = match[1];
                    }
                }
            });
            if (videoUrl && videos.length > 0) {
                videos[0].url = videoUrl;
            }

            // ✅ Meta fields (basic SEO-friendly defaults)
            // const metaTitle = title ? `${title} | Buy Online on Amazon` : "";
            // const metaDescription = description ? description.slice(0, 160) : "";
            // const metaKeywords = title ? title.split(" ").filter(w => w.length > 3) : [];

            return { title, description, inTheBox, price, category, brand, features, specs: specsArray, images, videos };
        });

        if (!productData.title && !productData.price && productData.specs.length === 0) {
            const pageText = await page.locator('body').innerText().catch(() => '');
            if (/robot check|captcha|continue shopping/i.test(pageText)) {
                throw new Error('Amazon blocked the product page with an interstitial or CAPTCHA.');
            }
        }

        // ✅ Validation warnings
        return addWarnings(productData);

    } catch (error) {
        console.error('Error scraping the page:', error);
        throw error;
    } finally {
        if (browser) {
            try {
                await browser.close();
            } catch (error) {
                console.warn('Could not close Amazon browser cleanly:', error.message);
            }
        }
    }
}

// Gateway adapter — keeps the server's crawlX(url) naming consistent.
export async function crawlAmazon(url) {
    if (!url || !/^https?:\/\//i.test(url)) {
        throw new Error("Provide a valid Amazon product URL");
    }
    const product = await scrapeProduct(url);
    if (!product) throw new Error("Amazon scrape failed (page blocked or layout changed)");
    return product;
}
