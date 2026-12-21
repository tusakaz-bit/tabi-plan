const axios = require('axios');
const { GoogleGenAI } = require('@google/genai');

const RAKUTEN_APP_ID = 'ecc263bd-2573-4a88-933e-159e08ff4fff';
const RAKUTEN_AFFILIATE_ID = '047ad0f1.183c70cf.047ad0f2.1e4c3769';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const CITIES = [
    { name: '東京', id: 'tokyo', middle: 'tokyo', small: 'tokyo', detail: 'A', keyword: '東京駅' },
    { name: '大阪', id: 'osaka', middle: 'osaka', small: 'shi', detail: 'D', keyword: '大阪駅' },
    { name: '京都', id: 'kyoto', middle: 'kyoto', small: 'shi', detail: 'B', keyword: '京都駅' },
    { name: '札幌', id: 'sapporo', middle: 'hokkaido', small: 'sapporo', detail: 'B', keyword: '札幌駅' },
    { name: '沖縄', id: 'okinawa', middle: 'okinawa', small: 'nahashi', detail: '', keyword: '国際通り' },
    { name: '福岡', id: 'fukuoka', middle: 'hukuoka', small: 'fukuoka', detail: '', keyword: '博多駅' }
];

/**
 * 都市スラッグと楽天トラベルAPIの都道府県名（address1）の対応表
 */
const CITY_PREFECTURE_MAP = {
    tokyo: '東京都',
    osaka: '大阪府',
    kyoto: '京都府',
    sapporo: '北海道',
    okinawa: '沖縄県',
    fukuoka: '福岡県',
    kanazawa: '石川県'
};

async function fetchRakutenApi(url, params, minReviewScore = 3.5, sortType = 'cheap', count = 3, expectedPrefecture = null) {
    const maxRetries = 3;
    let responseData = null;

    for (let attempt = 1; attempt <= maxRetries; attempt++) {
        try {
            await sleep(1000); // 楽天APIのレート制限（429エラー）を回避するための待機
            const response = await axios.get(url, {
                params,
                timeout: 15000,
                headers: { 'Referer': 'https://tabi-plan.org/', 'Origin': 'https://tabi-plan.org' }
            });
            responseData = response.data;
            break;
        } catch (error) {
            // 該当宿0件（404）はリトライ不要
            if (error.response && error.response.status === 404) {
                return [];
            }
            console.error(`Rakuten API Error (attempt ${attempt}/${maxRetries}): ${error.message}`);
            if (attempt < maxRetries) {
                await sleep(2500);
            }
        }
    }

    if (responseData && responseData.hotels && responseData.hotels.length > 0) {
        let filteredHotels = responseData.hotels
            .map(h => h.hotel[0].hotelBasicInfo)
            .filter(h => h.hotelMinCharge && h.hotelMinCharge >= 3000); // 1000円未満（¥1バグ）を除外

        // 都道府県（address1）による厳格フィルタリング（別県混入の完全防止）
        if (expectedPrefecture) {
            filteredHotels = filteredHotels.filter(h => (h.address1 || '').trim() === expectedPrefecture);
        }

        // 民泊・ホステル・民宿等の除外
        filteredHotels = filteredHotels.filter(h => {
            const name = (h.hotelName || '').toLowerCase();
            return !name.includes('民泊') && !name.includes('民宿') && !name.includes('ホステル') && !name.includes('ゲストハウス') && !name.includes('キャビン') && !name.includes('bnb');
        });

        // レビュー点数と件数での足切り
        if (minReviewScore > 0) {
            filteredHotels = filteredHotels.filter(h => h.reviewAverage && h.reviewAverage >= minReviewScore && h.reviewCount && h.reviewCount >= 5);
        }

        // ソート
        if (sortType === 'review') {
            // レビュー評価が高い順（同点なら件数順）
            filteredHotels.sort((a, b) => {
                if (b.reviewAverage !== a.reviewAverage) return b.reviewAverage - a.reviewAverage;
                return (b.reviewCount || 0) - (a.reviewCount || 0);
            });
        } else {
            // 最安値順 (cheap)
            filteredHotels.sort((a, b) => a.hotelMinCharge - b.hotelMinCharge);
        }
        
        if (filteredHotels.length > 0) {
            // 上位 count 件を返す
            return filteredHotels.slice(0, count).map(hotel => {
                const hotelNo = hotel.hotelNo;
                const affiliateUrl = `https://hb.afl.rakuten.co.jp/hgc/047ad0f1.183c70cf.047ad0f2.1e4c3769/tabiplan-web/?pc=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${hotelNo}%2F${hotelNo}.html&m=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${hotelNo}%2F${hotelNo}.html`;
                return {
                    hotelNo: hotelNo,
                    name: hotel.hotelName,
                    address1: (hotel.address1 || '').trim(),
                    address2: (hotel.address2 || '').trim(),
                    price: hotel.hotelMinCharge,
                    url: affiliateUrl,
                    imageUrl: hotel.hotelImageUrl,
                    special: hotel.hotelSpecial,
                    reviewAverage: hotel.reviewAverage,
                    reviewCount: hotel.reviewCount
                };
            });
        }
    }
    return [];
}

// Gemini APIを使用して、はてなブログ用のCVR特化型オリジナル紹介文と評価短評を生成する
async function generateHatenaAIContent(hotelInfo) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `
以下のホテル情報をもとに、下記2つのテキストをJSON形式で生成してください。
楽天APIの元の説明文のコピペは禁止です。

【ホテル情報】
ホテル名: ${hotelInfo.name}
キャッチコピー: ${hotelInfo.special || 'なし'}
参考価格目安: ${hotelInfo.price ? hotelInfo.price + '円〜' : '不明'}
クチコミ評価: ${hotelInfo.reviewAverage || '4.0'} / 5.0（${hotelInfo.reviewCount || 0}件）

【作成ルール・トーン＆マナー（厳守）】
1. **文字数と構成の完全固定**:
   - description（紹介文）は、必ず「2文〜3文以内（合計100文字程度）」で簡潔にまとめること。
   - 段落分け（改行）をせず、スッキリとした1つのパラグラフとして出力すること。
2. **出力禁止事項（ポエム・営業トークの禁止）**:
   - 「春夏秋冬」「秋の連休」「GW」「年末年始」などの季節や時期を限定するワードは絶対に使用しないこと（通年使える文章にすること）。
   - 「早めのご予約をおすすめします」「いかがでしょうか？」などのユーザーへの語りかけや営業トークを含めないこと。
   - エッセイ調、ポエム調の過剰な形容詞を避けること。
3. **記載すべき内容（客観的事実のみ）**:
   - アクセス（駅チカなど）、清潔感、設備（大浴場など）、コスパの良さといった「客観的な強み」のみを抽出し、端的に説明すること。
4. 「バグ級」「コスパ崩壊」「発見！」などの品のない安易な煽りワードは一切禁止します。

【出力フォーマット（必ずこのJSONのみを出力すること）】
{
  "summary": "このホテルの最大の魅力や客観的強みを端的にまとめた30〜40文字程度の短評。",
  "description": "ルールに従って抽出した客観的事実のみのオリジナル紹介文（100文字程度、2〜3文、改行なし）。"
}
`;
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: prompt,
        });
        // JSON部分のみを抽出してパース
        const rawText = response.text.trim();
        const jsonMatch = rawText.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
            const parsed = JSON.parse(jsonMatch[0]);
            return {
                summary: (parsed.summary || '').substring(0, 65),  // 最大65文字に安全制限
                description: parsed.description || ''
            };
        }
        // JSONパース失敗時はフォールバックとして本文のみ返す
        return { summary: null, description: rawText };
    } catch (e) {
        console.error("Error generating AI content for Hatena:", e);
        return null;
    }
}

async function generateHtmlBody(city, intro, hotels) {
    let body = `<p style="font-size: 0.8rem; color: #888888; text-align: left; letter-spacing: 0.5px;">PR：本ページはプロモーションが含まれています</p>\n<p>${intro}</p>\n<hr />\n`;

    for (let index = 0; index < hotels.length; index++) {
        const hotel = hotels[index];
        // レビューの星表示を作成
        let reviewHtml = '';
        if (hotel.reviewAverage) {
            reviewHtml = `<p style="font-size: 0.95rem; color: #f39c12; margin: 5px 0; font-weight: bold;">★ ${hotel.reviewAverage} <span style="color: #666; font-size: 0.8rem; font-weight: normal;">(${hotel.reviewCount}件の評価)</span></p>`;
        }

        // Gemini AIでCVR特化のオリジナル紹介文＋評価短評を生成
        console.log(`Generating AI intro for Hatena: ${hotel.name}...`);
        const aiResult = await generateHatenaAIContent(hotel);

        let aiSummary = null;
        let aiDescription = '';

        if (aiResult) {
            aiSummary = aiResult.summary || null;
            aiDescription = aiResult.description || '';
        }

        // AI生成に失敗した場合は従来のテキスト抽出にフォールバック
        if (!aiDescription) {
            let specialText = hotel.special || '';
            let match = specialText.match(/^([^。！？]{10,120}[。！？])/);
            aiDescription = match ? match[1] : (specialText.length > 120 ? specialText.substring(0, 120) + '...' : specialText);
        }

        // スマホでの読みやすさを究極にするため、句点「。」ごとに1行（2回の改行）空ける処理
        aiDescription = aiDescription.replace(/。/g, '。\n\n').trim();

        // AIが生成したホテルごとの評価短評バッジ（失敗時は非表示）
        const aiBadgeHtml = aiSummary
            ? `<span style="background: #FAFAFA; border: 1px solid #90B4CE; color: #333333; font-size: 0.75rem; padding: 2px 6px; border-radius: 3px; font-weight: bold; margin-bottom: 5px; display: inline-block;">${aiSummary}</span><br>`
            : '';

        body += `
<h3 style="border-left: 5px solid #90B4CE; padding-left: 15px; margin-top: 30px; margin-bottom: 15px; color: #333333;">${index + 1}. ${hotel.name}</h3>
<div style="display: flex; flex-wrap: wrap; gap: 20px; align-items: flex-start; background: #FAFAFA; padding: 20px; border-radius: 8px; border: 1px solid #e2e8f0;">
    <div style="flex: 1; min-width: 200px; position: relative;">
        <img src="${hotel.imageUrl}" alt="${hotel.name}" style="width: 100%; border-radius: 4px; box-shadow: 0 4px 8px rgba(0,0,0,0.05); display: block;" />
        <div style="position: absolute; bottom: 8px; left: 8px; background: rgba(255, 255, 255, 0.8); color: #333333; padding: 2px 8px; font-size: 0.7rem; border-radius: 3px; font-weight: bold; pointer-events: none; z-index: 5;">Rakuten Travel</div>
    </div>
    <div style="flex: 2; min-width: 250px;">
        ${reviewHtml}
        <p style="font-size: 0.95rem; color: #333333; margin-bottom: 15px; line-height: 1.8; background: #FFFFFF; padding: 15px; border-radius: 4px; border: 1px solid #e2e8f0; white-space: pre-wrap;">${aiBadgeHtml}${aiBadgeHtml ? '<br>' : ''}${aiDescription}</p>
        <p style="font-size: 1.2rem; color: #e63946; font-weight: bold; margin-bottom: 15px;">参考価格：¥${Number(hotel.price).toLocaleString()}〜 / 泊</p>\n        <p style="font-size: 0.85rem; color: #666; margin-top: 0; margin-bottom: 15px;">（※日程やプランにより変動します）</p>
        <p><a href="${hotel.url}" target="_blank" style="display: block; background: #90B4CE; color: #FFFFFF !important; padding: 12px 10px; text-decoration: none; border-radius: 4px; font-weight: bold; text-align: center; box-sizing: border-box; font-size: 0.95rem; border: 1px solid #7a9cb5;">空室状況と料金をチェック</a></p>
    </div>
</div>
`;
    }

    body += `
<hr style="margin-top: 40px; border: none; border-top: 1px solid #e2e8f0;" />
<div style="background: #FAFAFA; border: 1px solid #90B4CE; padding: 25px; border-radius: 8px; text-align: center;">
    <h4 style="margin-top: 0; color: #333333; font-size: 1.2rem;">✨ ${city.name}の観光をもっと楽しむなら ✨</h4>
    <p style="font-size: 0.95rem; color: #333333; margin-bottom: 20px; line-height: 1.6;">
        宿泊費を賢く抑えた予算で、旅先でしかできない極上の体験を。地元民しか知らない隠れ家スポットや、賢く贅沢な旅（Smart & Luxury）のプランニングは、Tabi Plan公式サイトで！
    </p>
    <a href="https://tabi-plan.org/${city.id}/" style="display: inline-block; background: #90B4CE; color: #FFFFFF !important; padding: 12px 30px; text-decoration: none; border-radius: 6px; font-weight: bold; box-shadow: 0 2px 4px rgba(0,0,0,0.05); border: 1px solid #7a9cb5;">
        Tabi Plan ${city.name}特設ガイドを見る
    </a>
</div>
<p style="font-size: 0.8rem; color: #94a3b8; text-align: right; margin-top: 15px;">
    ※表示価格や評価はAI解析時点のものです。最新の情報はリンク先で必ずご確認ください。<br />
    運営者情報・お問い合わせは、<a href="https://docs.google.com/forms/d/e/1FAIpQLSet-9B7CK7vMy61OyLAEJCCJfftV-VoUGM1OIB_tULGeglcHw/viewform?usp=pp_url" target="_blank" style="color: #64748b; text-decoration: underline;">お問い合わせフォーム</a>よりご連絡ください。
</p>`;
    
    return body;
}

/**
 * 実行環境のOSタイムゾーン（UTC/JST等）に一切依存せず、
 * 日本時間（Asia/Tokyo）の年・月・日・ISO日付・エポック日数を正確に取得する
 */
function getJstDateParts(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);

    const year = parseInt(parts.find(p => p.type === 'year').value, 10);
    const month = parseInt(parts.find(p => p.type === 'month').value, 10);
    const day = parseInt(parts.find(p => p.type === 'day').value, 10);
    const mm = String(month).padStart(2, '0');
    const dd = String(day).padStart(2, '0');
    const isoDate = `${year}-${mm}-${dd}`;
    // 日本時間のカレンダー日付に基づく確定エポック日数（0:00〜23:59 JSTの間で一切ブレない）
    const epochDays = Math.floor(Date.UTC(year, month - 1, day) / (24 * 60 * 60 * 1000));

    return {
        year,
        month,
        day,
        isoDate,
        jpDate: `${year}年${month}月${day}日`,
        jpMonthDay: `${month}月${day}日`,
        epochDays
    };
}

function getDateString(date = new Date()) {
    return getJstDateParts(date).jpDate;
}

module.exports = {
    RAKUTEN_APP_ID,
    RAKUTEN_AFFILIATE_ID,
    CITIES,
    CITY_PREFECTURE_MAP,
    fetchRakutenApi,
    generateHtmlBody,
    getJstDateParts,
    getDateString
};
