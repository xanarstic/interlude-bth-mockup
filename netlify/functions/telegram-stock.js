// Netlify Function: Fetches & parses public posts from https://t.me/s/interludebatam
// Tailored to Interlude Batam's exact caption format (SKU, variants, sizes with ❌ sold markers, multi-photo albums).

const CHANNEL = "interludebatam";

function decodeHtml(str) {
  return str
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#036;/g, "$")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function detectCategory(text) {
  const t = text.toLowerCase();
  if (/\b(cap|beanie|bucket hat|hat|kupluk|topi)\b/.test(t)) return "Headwear";
  if (/\b(hoodie|zip|crewneck|sweater|jacket|parka|fleece|cardigan|knit)\b/.test(t)) return "Outerwear";
  if (/\b(tee|t-shirt|longsleeve|ls|kaos|shirt|polo|jersey|tank)\b/.test(t)) return "Tops";
  if (/\b(jeans|pants|pant|cargo|short|shorts|denim|trouser)\b/.test(t)) return "Bottoms";
  if (/\b(shoe|sneaker|dunk|jordan|yeezy|samba|gazelle|new balance|nb\s?\d|air force|af1|footwear|sandal|slide|boots)\b/.test(t)) return "Footwear";
  return "Accessories";
}

function extractPrice(text) {
  const rpMatch = text.match(/rp\.?\s*([\d.,]+)\s*(?:-,)?/i);
  if (rpMatch) {
    const cleanNum = rpMatch[1].replace(/[.,]+$/, "");
    return `Rp ${cleanNum}`;
  }
  const shortMatch = text.match(/\b(\d{2,4})\s?(k|rb|ribu)\b/i);
  if (shortMatch) return `Rp ${shortMatch[1]}${shortMatch[2].toLowerCase()}`;
  return "Ask Admin";
}

function parseOptionsAndSizes(lines) {
  const options = [];
  let hasAvailable = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // Format 1: "Ready Size : S❌, M" or "Ready Size : L2, XL1"
    const sizeMatch = line.match(/ready\s*size\s*[:\-]\s*(.+)/i);
    if (sizeMatch) {
      const parts = sizeMatch[1].split(/[,/|]+/).map(s => s.trim()).filter(Boolean);
      for (const part of parts) {
        const isSold = /❌|sold|habis/i.test(part);
        const clean = part.replace(/❌/g, "").replace(/\s+/g, "").trim();
        if (clean) {
          options.push({ label: clean, available: !isSold });
          if (!isSold) hasAvailable = true;
        }
      }
      continue;
    }

    // Format 2: "Ready : 2pcs"
    const readyQtyMatch = line.match(/^ready\s*[:\-]\s*(\d+\s*pcs?)/i);
    if (readyQtyMatch) {
      options.push({ label: `Ready (${readyQtyMatch[1]})`, available: true });
      hasAvailable = true;
      continue;
    }

    // Format 3: Color/variant lines like "beige : 2pcs" or "nvy : ❌"
    const variantMatch = line.match(/^([a-z0-9\s._-]{2,18})\s*:\s*(.+)$/i);
    if (variantMatch && !/^(rp|harga|price|ready\s*size)/i.test(variantMatch[1])) {
      const key = variantMatch[1].trim();
      const val = variantMatch[2].trim();
      const isSold = /❌|0\s*pcs|sold|habis/i.test(val);
      const cleanVal = val.replace(/❌/g, "").trim();
      options.push({ label: cleanVal && !isSold ? `${key} (${cleanVal})` : key, available: !isSold });
      if (!isSold) hasAvailable = true;
    }
  }

  return { options, hasAvailable };
}

function parseTelegramHtml(html) {
  const blocks = html.split('<div class="tgme_widget_message_wrap');
  const items = [];

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];

    const postMatch = block.match(/data-post="([^"]+)"/);
    if (!postMatch) continue;
    const postId = postMatch[1];

    // Extract ALL photos in the post (supports multi-photo albums)
    const images = [];
    const photoRegex = /tgme_widget_message_photo_wrap[^>]*style="[^"]*background-image:url\('([^']+)'\)/g;
    let pm;
    while ((pm = photoRegex.exec(block)) !== null) {
      if (pm[1] && !images.includes(pm[1])) images.push(pm[1]);
    }

    const textMatch = block.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const rawText = textMatch ? decodeHtml(textMatch[1]) : "";

    if (images.length === 0 && !rawText) continue;

    const lines = rawText.split("\n").map(l => l.trim()).filter(Boolean);
    if (lines.length === 0) continue;

    // Skip pinned announcement / promo text posts that don't look like product listings
    if (/sale buy 1 get 1/i.test(rawText) && images.length === 0) continue;

    // Detect SKU on first line (e.g., "02149", "12118")
    let sku = null;
    let titleLines = [...lines];
    if (/^\d{4,6}$/.test(lines[0])) {
      sku = lines[0];
      titleLines = lines.slice(1);
    }

    // Build clean product title before "Ready" / "Rp" lines
    const nameParts = [];
    for (const l of titleLines) {
      if (/^(ready|rp\.?|harga)/i.test(l)) break;
      nameParts.push(l);
      if (nameParts.length >= 2) break;
    }
    const name = nameParts.join(" ").slice(0, 90) || titleLines[0] || "Interlude Item";

    const price = extractPrice(rawText);
    const { options, hasAvailable } = parseOptionsAndSizes(lines);
    const category = detectCategory(rawText);

    const allSoldExplicit = options.length > 0 && !hasAvailable;
    const textSold = /\b(sold out|all sold|habis)\b/i.test(rawText);
    let status = "READY";
    if (allSoldExplicit || textSold) status = "SOLD";
    else if (/\b(sale|promo|diskon|b1g1|buy 1 get 1)\b/i.test(rawText)) status = "SALE";

    const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/);
    const date = timeMatch ? timeMatch[1] : null;

    items.push({
      id: postId,
      sku,
      name,
      caption: rawText,
      category,
      price,
      status,
      options: options.length > 0 ? options : [{ label: "Ask Admin", available: true }],
      sizes: options.filter(o => o.available).map(o => o.label),
      image: images[0] || null,
      images,
      postUrl: `https://t.me/${postId}`,
      date
    });
  }

  return items;
}

async function fetchChannelPage(url) {
  const res = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; InterludeStorefront/1.0)" }
  });
  if (!res.ok) throw new Error(`Telegram returned ${res.status}`);
  return await res.text();
}

exports.handler = async function () {
  try {
    const html1 = await fetchChannelPage(`https://t.me/s/${CHANNEL}`);
    let items = parseTelegramHtml(html1);

    // Fetch 1 older page to get ~30-40 recent stock items
    if (items.length > 0) {
      const oldestPostNum = items[0].id.split("/")[1];
      if (oldestPostNum && /^\d+$/.test(oldestPostNum)) {
        try {
          const html2 = await fetchChannelPage(`https://t.me/s/${CHANNEL}?before=${oldestPostNum}`);
          const olderItems = parseTelegramHtml(html2);
          items = [...olderItems, ...items];
        } catch {
          // Ignore pagination error, keep page 1
        }
      }
    }

    // Deduplicate by id and return newest first
    const seen = new Set();
    const uniqueNewest = items.reverse().filter(item => {
      if (seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    }).slice(0, 40);

    return {
      statusCode: 200,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=300",
        "Access-Control-Allow-Origin": "*"
      },
      body: JSON.stringify({
        source: `t.me/${CHANNEL}`,
        syncedAt: new Date().toISOString(),
        count: uniqueNewest.length,
        items: uniqueNewest
      })
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: err.message, items: [] })
    };
  }
};
