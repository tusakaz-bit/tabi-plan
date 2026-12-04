/**
 * post_to_hatena.js
 * はてなブログへ毎日自動投稿するスクリプト（画像付きホテルカード版）
 *
 * ■ 投稿内容
 *   - 楽天APIから取得した最新ホテル情報（都道府県完全一致・件数保証）
 *   - Gemini AIによるオリジナル紹介文
 *   - tabi-plan.org 公式サイトへの誘導ボタン
 *
 * ■ 毎日ローテーション
 *   niche_config.json に定義されたニッチページを日替わりで選択
 *   （3件揃わない場合は別エリアへフォールバック、または実件数に合わせてタイトルを動的変更）
 */

const axios = require('axios');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const {
    getDateString,
    fetchRakutenApi,
    generateHtmlBody,
    CITY_PREFECTURE_MAP,
    RAKUTEN_APP_ID,
    RAKUTEN_AFFILIATE_ID
} = require('./utils');
const { HistoryManager } = require('./history_manager');

const historyManager = new HistoryManager();

// ========================================
// はてなブログ認証設定
// ========================================
const HATENA_ID = (process.env.HATENA_ID || '').trim();
const HATENA_BLOG_ID = (process.env.HATENA_BLOG_ID || '').trim();
const HATENA_API_KEY = (process.env.HATENA_API_KEY || '').trim();

/**
 * WSSE認証ヘッダーを生成する
 */
function getWsseAuthHeaders() {
    const nonceBytes = crypto.randomBytes(20);
    const nonceBase64 = nonceBytes.toString('base64');
    const created = new Date().toISOString();
    const digest = crypto.createHash('sha1')
        .update(Buffer.concat([nonceBytes, Buffer.from(created), Buffer.from(HATENA_API_KEY)]))
        .digest('base64');
    const wsseHeader = `UsernameToken Username="${HATENA_ID}", PasswordDigest="${digest}", Nonce="${nonceBase64}", Created="${created}"`;
    return {
        'X-WSSE': wsseHeader,
        'Authorization': 'WSSE profile="UsernameToken"'
    };
}

/**
 * はてなブログへ記事を投稿する
 * @param {string} title - 記事タイトル
 * @param {string} body - 記事本文（HTML）
 * @param {string[]} tags - カテゴリタグの配列
 */
async function postToHatena(title, body, tags) {
    if (!HATENA_ID || !HATENA_BLOG_ID || !HATENA_API_KEY) {
        console.log('⚠️ Hatenaの認証情報が未設定です。投稿をスキップします。');
        console.log('  → GitHub Secrets に HATENA_ID / HATENA_BLOG_ID / HATENA_API_KEY を設定してください。');
        return;
    }

    const url = `https://blog.hatena.ne.jp/${HATENA_ID}/${HATENA_BLOG_ID}/atom/entry`;
    const tagsXml = tags.map(tag => `  <category term="${tag}" />`).join('\n');

    const xml = `<?xml version="1.0" encoding="utf-8"?>
<entry xmlns="http://www.w3.org/2005/Atom"
       xmlns:app="http://www.w3.org/2007/app">
  <title>${title}</title>
  <content type="text/html"><![CDATA[
${body}
  ]]></content>
${tagsXml}
  <app:control>
    <app:draft>no</app:draft>
  </app:control>
</entry>`;

    try {
        const response = await axios.post(url, xml, {
            headers: {
                'Content-Type': 'application/xml',
                ...getWsseAuthHeaders()
            }
        });
        console.log(`✅ はてなブログに投稿しました: ${title} (Status: ${response.status})`);
    } catch (error) {
        console.error(`❌ はてなブログ投稿エラー [${title}]:`,
            error.response ? error.response.status : '',
            error.response ? error.response.data : error.message
        );
    }
}

/**
 * 実際のホテル件数に合わせてタイトルを動的に生成する（件数とタイトルの不一致を完全防止）
 * @param {string} dateStr - 日付文字列
 * @param {string} cityName - 都市名
 * @param {number} count - 実際に掲載されるホテル件数
 * @returns {string}
 */
function buildDynamicHatenaTitle(dateStr, cityName, count) {
    if (count >= 3) {
        return `【${dateStr}】${cityName}のおすすめホテル！高コスパで厳選した人気宿 TOP3`;
    }
    if (count === 2) {
        return `【${dateStr}】${cityName}のおすすめホテル！高コスパで厳選した人気宿 厳選2選`;
    }
    return `【${dateStr}】${cityName}のおすすめホテル！高コスパで厳選した人気宿`;
}

/**
 * ホテル配列に重複なく追加するヘルパー
 */
function mergeUniqueHotels(existing, incoming, expectedPrefecture) {
    const seen = new Set(existing.map(h => h.hotelNo || h.name));
    const merged = [...existing];
    for (const h of (incoming || [])) {
        // 最終都道府県一致チェック
        if (expectedPrefecture && (h.address1 || '').trim() !== expectedPrefecture) {
            continue;
        }
        const key = h.hotelNo || h.name;
        if (!seen.has(key)) {
            seen.add(key);
            merged.push(h);
        }
    }
    return merged;
}

/**
 * 指定されたニッチ条件に対して、都道府県完全一致・最大30件母数から候補を取得して3件選定する
 * @param {Object} niche - niche_config.json の1エントリ
 * @returns {Promise<{ hotels: Array, expectedPrefecture: string|null }>}
 */
async function fetchVerifiedHotelsForNiche(niche) {
    const expectedPrefecture = CITY_PREFECTURE_MAP[niche.city] || null;
    const apiUrl = 'https://openapi.rakuten.co.jp/engine/api/Travel/KeywordHotelSearch/20170426';
    const baseParams = {
        applicationId: RAKUTEN_APP_ID,
        accessKey: 'pk_5MWJwVdIjLhdoj7Zg1RriahaHY2JahwsKyl6c3KDRkG',
        affiliateId: RAKUTEN_AFFILIATE_ID,
        format: 'json',
        keyword: niche.searchParams.keyword,
        hits: 30, // フィルター後の3件確保を安定させるため最大30件を取得
        sort: 'standard'
    };

    const minReview = (niche.filters && niche.filters.minReview) ? niche.filters.minReview : 3.5;
    const fallbackMinReview = (niche.fallbackFilters && niche.fallbackFilters.minReview) ? niche.fallbackFilters.minReview : 3.0;

    let candidates = [];

    // 1. 通常キーワード＋通常レビュー基準で取得
    const res1 = await fetchRakutenApi(apiUrl, baseParams, minReview, 'cheap', 30, expectedPrefecture);
    candidates = mergeUniqueHotels(candidates, res1, expectedPrefecture);

    // 2. 3件未満の場合はフォールバック評価（3.0等）で追加取得
    if (candidates.length < 3) {
        const res2 = await fetchRakutenApi(apiUrl, baseParams, fallbackMinReview, 'cheap', 30, expectedPrefecture);
        candidates = mergeUniqueHotels(candidates, res2, expectedPrefecture);
    }

    // 3. まだ3件未満かつ extraKeywords が定義されている場合は追加検索
    if (candidates.length < 3 && niche.searchParams && Array.isArray(niche.searchParams.extraKeywords)) {
        for (const extraKw of niche.searchParams.extraKeywords) {
            const extraParams = { ...baseParams, keyword: extraKw };
            const extraRes = await fetchRakutenApi(apiUrl, extraParams, fallbackMinReview, 'cheap', 30, expectedPrefecture);
            candidates = mergeUniqueHotels(candidates, extraRes, expectedPrefecture);
            if (candidates.length >= 10) break;
        }
    }

    // 4. それでも3件未満の場合は都市名（例：「福岡」「東京」）で検索し、同一都道府県の優良宿を補充
    if (candidates.length < 3) {
        const cityParams = { ...baseParams, keyword: niche.cityName };
        const cityRes = await fetchRakutenApi(apiUrl, cityParams, minReview, 'cheap', 30, expectedPrefecture);
        candidates = mergeUniqueHotels(candidates, cityRes, expectedPrefecture);
    }

    if (candidates.length === 0) {
        return { hotels: [], expectedPrefecture };
    }

    // 5. 30日以内の重複を除外して最大3件を選定
    const hotelExtractor = h => ({
        hotelNo: h.hotelNo || null,
        hotelName: h.name
    });

    let selected = historyManager.selectMultipleHotelsWithInterval(candidates, hotelExtractor, 3, 30);

    // 6. 投稿直前の最終都道府県アサーション（別県混入の完全防止）
    if (expectedPrefecture) {
        selected = selected.filter(h => (h.address1 || '').trim() === expectedPrefecture);
    }

    return { hotels: selected, expectedPrefecture };
}

// ========================================
// メイン処理
// ========================================
async function run(options = {}) {
    const isDryRun = Boolean(
        options.dryRun ||
        process.argv.includes('--dry-run') ||
        process.env.DRY_RUN === 'true'
    );

    console.log(`🚀 はてなブログ自動投稿スクリプトを開始します...${isDryRun ? ' [DRY RUN MODE]' : ''}`);

    const configPath = path.join(__dirname, 'niche_config.json');
    const niches = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const nicheKeys = Object.keys(niches);

    const now = new Date();
    const jstDate = new Date(now.toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
    const epochDays = Math.floor(jstDate.getTime() / (24 * 60 * 60 * 1000));
    const startIdx = typeof options.startIndex === 'number' ? options.startIndex : (epochDays % nicheKeys.length);

    let chosenNiche = null;
    let chosenHotels = [];
    let chosenPrefecture = null;

    // 原則：3件揃うエリアを選定する（揃わない場合は次のエリアへフォールバック）
    let bestPartialNiche = null;
    let bestPartialHotels = [];
    let bestPartialPrefecture = null;

    const maxAttempts = Math.min(nicheKeys.length, 6);
    for (let offset = 0; offset < maxAttempts; offset++) {
        const key = nicheKeys[(startIdx + offset) % nicheKeys.length];
        const niche = niches[key];
        const expectedPref = CITY_PREFECTURE_MAP[niche.city] || '指定なし';
        console.log(`📌 候補エリア確認 [${offset + 1}/${maxAttempts}]: ${niche.cityName} (${expectedPref}) / ${niche.keyword}`);

        const { hotels, expectedPrefecture } = await fetchVerifiedHotelsForNiche(niche);
        console.log(`   → 厳格フィルタ通過件数: ${hotels.length}件 (都道府県: ${expectedPrefecture || '未指定'})`);

        if (hotels.length >= 3) {
            chosenNiche = niche;
            chosenHotels = hotels.slice(0, 3);
            chosenPrefecture = expectedPrefecture;
            break;
        }

        if (hotels.length > bestPartialHotels.length) {
            bestPartialNiche = niche;
            bestPartialHotels = hotels;
            bestPartialPrefecture = expectedPrefecture;
        }
    }

    // 3件揃うエリアが見つからず、1〜2件のエリアがある場合のみフォールバック採用
    if (!chosenNiche && bestPartialHotels.length > 0) {
        console.warn(`⚠️ 3件揃うエリアが見つからなかったため、${bestPartialHotels.length}件のエリア（${bestPartialNiche.cityName}）を採用します。`);
        chosenNiche = bestPartialNiche;
        chosenHotels = bestPartialHotels;
        chosenPrefecture = bestPartialPrefecture;
    }

    // 0件の場合は安全に投稿をスキップして終了
    if (!chosenNiche || chosenHotels.length === 0) {
        console.error('❌ すべての候補エリアで有効なホテルが0件だったため、本日の投稿をスキップします。');
        return { skipped: true, reason: 'No verified hotels found' };
    }

    // 件数とタイトルの整合性を保証した動的タイトル生成
    const dateStr = getDateString();
    const title = buildDynamicHatenaTitle(dateStr, chosenNiche.cityName, chosenHotels.length);

    console.log(`✅ 最終選定エリア: ${chosenNiche.cityName} (${chosenPrefecture})`);
    console.log(`✅ 選定ホテル (${chosenHotels.length}件):`);
    chosenHotels.forEach((h, idx) => {
        console.log(`   ${idx + 1}. ${h.name} [address1: ${h.address1}, ¥${h.price}]`);
    });
    console.log(`📝 記事タイトル: ${title}`);

    if (isDryRun) {
        console.log('🧪 [DRY RUN] 実投稿および履歴記録をスキップして終了します。');
        return {
            skipped: false,
            dryRun: true,
            niche: chosenNiche,
            expectedPrefecture: chosenPrefecture,
            title,
            hotels: chosenHotels
        };
    }

    // 導入文（イントロ）
    const intro = `${chosenNiche.cityName}で「${chosenNiche.keyword}」を探しているあなたへ。毎朝自動更新している <a href="https://tabi-plan.org/${chosenNiche.city}/${chosenNiche.slug}/" style="color: #90B4CE; font-weight: bold;">Tabi Plan ${chosenNiche.cityName}特設ページ</a> から、本日の注目ホテルをピックアップしてご紹介します！`;
    const cityObj = { name: chosenNiche.cityName, id: chosenNiche.city };

    console.log('🤖 Gemini AIでホテル紹介文を生成中...');
    const body = await generateHtmlBody(cityObj, intro, chosenHotels);

    // はてなブログへ投稿
    const tags = [chosenNiche.cityName, 'ホテル', '旅行', '高コスパホテル', 'TabiPlan'];
    await postToHatena(title, body, tags);

    // 投稿履歴を記録
    for (const h of chosenHotels) {
        historyManager.recordPost({
            hotelNo: h.hotelNo || null,
            hotelName: h.name,
            category: 'hatena'
        });
    }

    console.log('✅ 完了しました。');
    return {
        skipped: false,
        dryRun: false,
        title,
        hotels: chosenHotels
    };
}

if (require.main === module) {
    run().catch(err => {
        console.error('予期しないエラー:', err);
        process.exit(1);
    });
}

module.exports = {
    buildDynamicHatenaTitle,
    fetchVerifiedHotelsForNiche,
    run
};
