// Netlify Function: Fetches public posts from https://t.me/s/interludebatam
// Zero external npm dependencies — deploys instantly on Netlify.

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
  if (/(hoodie|zip|crewneck|sweater|jacket|parka|fleece)/.test(t)) return "Hoodies";
  if (/(tee|t-shirt|kaos|shirt|polo|jersey)/.test(t)) return "Tees";
  if (/(shoe|sneaker|dunk|jordan|yeezy|samba|gazelle|new balance|nb\s?\d|air force|af1|footwear|sandal|slide)/.test(t)) return "Footwear";
  return "Accessories";
}

function extractPrice(text) {
  const rpMatch = text.match(/(?:rp\.?\s*|idr\s*)([\d.,]+(?:\s*(?:rb|ribu|k|jt|juta))?)/i);
  if (rpMatch) return `Rp ${rpMatch[1].trim()}`;

  const shortMatch = text.match(/\b(\d{2,4})\s?(k|rb|ribu)\b/i);
  if (shortMatch) return `Rp ${shortMatch[1]}${shortMatch[2].toLowerCase()}`;

  return "Ask Admin";
}

function extractSizes(text) {
  const explicit = text.match(/size[s]?\s*[:\-]?\s*([^\n]+)/i);
  if (explicit) {
    const tokens = explicit[1]
      .split(/[,/|•\s]+/)
      .map(s => s.trim().toUpperCase())
      .filter(s => /^(XXS|XS|S|M|L|XL|XXL|XXXL|OS|ONE|3[5-9]|4[0-7])$/.test(s));
    if (tokens.length > 0) return [...new Set(tokens)];
  }

  const fallback = text.match(/\b(XS|S|M|L|XL|XXL|3[6-9]|4[0-6])\b/g);
  if (fallback && fallback.length > 0) {
    return [...new Set(fallback.map(s => s.toUpperCase()))].slice(0, 5);
  }

  return ["ASK SIZE"];
}

function detectStatus(text) {
  const t = text.toLowerCase();
  if (/\b(sold|sold out|habis|booked)\b/.test(t)) return "SOLD";
  if (/\b(sale|sales|promo|diskon|discount|steal)\b/.test(t)) return "SALE";
  return "READY";
}

function parseTelegramHtml(html) {
  const blocks = html.split('<div class="tgme_widget_message_wrap');
  const items = [];

  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i];

    const postMatch = block.match(/data-post="([^"]+)"/);
    if (!postMatch) continue;
    const postId = postMatch[1];

    // Extract first photo URL if present
    const photoMatch = block.match(/tgme_widget_message_photo_wrap[^>]*style="[^"]*background-image:url\('([^']+)'\)/);
    const image = photoMatch ? photoMatch[1] : null;

    // Extract caption text
    const textMatch = block.match(/<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/);
    const rawText = textMatch ? decodeHtml(textMatch[1]) : "";

    // Skip service/empty posts without photo and text
    if (!image && !rawText) continue;

    const lines = rawText
      .split("\n")
      .map(l => l.trim())
      .filter(Boolean);

    const title = lines[0] ? lines[0].slice(0, 80) : "Interlude Ready Stock";
    const price = extractPrice(rawText);
    const sizes = extractSizes(rawText);
    const status = detectStatus(rawText);
    const category = detectCategory(rawText);

    const timeMatch = block.match(/<time[^>]*datetime="([^"]+)"/);
    const date = timeMatch ? timeMatch[1] : null;

    items.push({
      id: postId,
      name: title,
      caption: rawText,
      category,
      price,
      originalPrice: null,
      status,
      sizes,
      image,
      postUrl: `https://t.me/${postId}`,
      date,
      tag: status === "SOLD" ? "Sold Out" : status === "SALE" ? "On Sale" : "Telegram Drop"
    });
  }

  // Return newest first, limit to 30
  return items.reverse().slice(0, 30);
}

exports.handler = async function () {
  try {
    const response = await fetch(`https://t.me/s/${CHANNEL}`, {
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; InterludeCatalogBot/1.0)"
      }
    });

    if (!response.ok) {
      return {
        statusCode: 502,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: `Telegram returned ${response.status}`, items: [] })
      };
    }

    const html = await response.text();
    const items = parseTelegramHtml(html);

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
        count: items.length,
        items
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
