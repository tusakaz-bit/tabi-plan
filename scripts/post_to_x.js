process.env.TZ = 'Asia/Tokyo';
try { require('dotenv').config(); } catch (e) { /* dotenvが無い環境では無視 */ }
const fs = require('fs');
const path = require('path');
const {
    fetchRakutenApi,
    getJstDateParts,
    CITY_PREFECTURE_MAP,
    RAKUTEN_APP_ID,
    RAKUTEN_AFFILIATE_ID
} = require('./utils');
const { GoogleGenAI } = require('@google/genai');
const { HistoryManager } = require('./history_manager');

const historyManager = new HistoryManager();
const BASE_URL = 'https://tabi-plan.org';

/**
 * 禁止フレーズ一覧（ボット感・過度な煽り・SEO/規約リスクのある表現を除外）
 */
const FORBIDDEN_PHRASES = [
    '今日の宿選び',
    '絶対に失敗しない',
    '価格以上の感動',
    'ブックマーク推奨',
    'バグ級',
    'コスパ崩壊',
    '最安値',
    '格安',
    '安い',
    'ランキング'
];

/**
 * 3つの投稿切り口パターン定義
 */
const PATTERN_DEFINITIONS = {
    A: {
        code: 'A',
        label: '失敗回避・比較リスト型',
        summaryNote: '価格だけで選んで後悔しないための3つの選定基準を提示し、リプ欄へ誘導'
    },
    B: {
        code: 'B',
        label: '現地目線のワンポイントTips型',
        summaryNote: '駅出口・荷物移動・夜の動線・設備確認など現地の実用Tipsを1点提示'
    },
    C: {
        code: 'C',
        label: 'ターゲット特化・具体スペック型',
        summaryNote: '1行目でターゲットと予算帯・立地を明示し、句点ごとに改行した短文構成'
    }
};

/**
 * X（旧Twitter）の文字数カウント仕様に基づくポイント計算（半角1 / 全角2）
 * @param {string} str 対象文字列
 * @returns {number} 合計ポイント（上限280）
 */
function countXPoints(str) {
    if (!str) return 0;
    let points = 0;
    for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if ((code >= 0x0000 && code <= 0x007f) || (code >= 0xff61 && code <= 0xff9f)) {
            points += 1;
        } else {
            points += 2;
        }
    }
    return points;
}

/**
 * 禁止フレーズが含まれているか判定する
 * @param {string} text 判定対象テキスト
 * @returns {string|null} 検出された禁止フレーズ、無ければnull
 */
function findForbiddenPhrase(text) {
    if (!text) return null;
    for (const phrase of FORBIDDEN_PHRASES) {
        if (text.includes(phrase)) return phrase;
    }
    return null;
}

/**
 * 対象ニッチに対応するローカルHTMLページが存在するか検証する
 * @param {object} niche ニッチ設定オブジェクト
 * @returns {boolean}
 */
function verifyNichePageExists(niche) {
    if (!niche || !niche.city || !niche.slug) return false;
    const targetHtml = path.join(__dirname, '..', niche.city, niche.slug, 'index.html');
    return fs.existsSync(targetHtml);
}

/**
 * 宿データが対象都市の都道府県およびニッチ条件と厳密に一致するか検証する
 * @param {object} hotel 宿情報
 * @param {object} niche ニッチ設定
 * @param {string} expectedPref 期待する都道府県名（例: 東京都）
 * @returns {boolean}
 */
function isHotelStrictlyValid(hotel, niche, expectedPref) {
    if (!hotel || !expectedPref) return false;
    const addr1 = (hotel.address1 || '').trim();
    if (addr1 !== expectedPref) return false;

    const nameLower = (hotel.name || '').toLowerCase();
    const excludedWords = ['民泊', '民宿', 'ホステル', 'ゲストハウス', 'キャビン', 'bnb'];
    if (excludedWords.some(w => nameLower.includes(w))) return false;

    return true;
}

/**
 * ニッチのキーワードやスラッグから、テーマラベルと特徴ポイントを抽出する
 * @param {object} niche ニッチ設定
 * @returns {object} テーマ情報
 */
function resolveNicheTheme(niche) {
    const slug = niche.slug || '';
    const kw = (niche.keyword || '').replace(/安い|格安/g, '高コスパ');

    if (niche.isEv || slug.includes('ev-charge')) {
        return {
            themeName: 'EV充電対応ホテル',
            criteria: ['普通/急速充電の事前予約可否', '宿泊者専用の駐車枠と料金', '駅・幹線道路からの入りやすさ'],
            tip: 'EV充電付き宿は「先着順」か「要事前予約」かで当日の安心感が大きく変わります。出力kW数と駐車料金の別払い有無も予約前に要チェック。',
            targetLine: `EV充電できる宿を探す方向け。`,
            cardBadge: 'EV充電対応・駐車場あり'
        };
    }
    if (slug.includes('daiyokujo') || slug.includes('onsen')) {
        return {
            themeName: '大浴場付きホテル',
            criteria: ['最寄り駅出口からの徒歩分数', '大浴場の利用時間と混雑表示', '客室と浴室の清潔感'],
            tip: '大浴場付きホテルは21〜23時が最も混み合います。客室TVで混雑状況を確認できる宿や、深夜・早朝も入れる宿を選ぶと快適です。',
            targetLine: `広い大浴場で疲れを癒やしたい方向け。`,
            cardBadge: '駅近・大浴場完備'
        };
    }
    if (slug.includes('joshitabi') || slug.includes('couple')) {
        return {
            themeName: '女性旅・カップル向けホテル',
            criteria: ['大通り沿いで夜道が明るいか', 'カードキー等のセキュリティ', 'バス・トイレの清潔感や独立性'],
            tip: '同じエリアでも駅出口を1つ間違えると遠回りや暗い道になります。大通り沿い・商店街アーケード近くの宿だと夜の移動も安心です。',
            targetLine: `治安と清潔感を重視する女性旅・二人旅向け。`,
            cardBadge: 'セキュリティ安心・駅近'
        };
    }
    if (slug.includes('breakfast')) {
        return {
            themeName: '朝食付きホテル',
            criteria: ['朝食の開始時間とメニュー', '駅改札からの動線の短さ', 'スーツケースを広げやすい客室'],
            tip: '朝早い移動がある日は、朝食会場が6:30〜開いている宿を選ぶと予定に余裕が生まれます。ご当地メニューの有無も満足度の分かれ目です。',
            targetLine: `朝からしっかり食べて動きたい方向け。`,
            cardBadge: '駅近・朝食高評価'
        };
    }
    if (slug.includes('sogei')) {
        return {
            themeName: '送迎・空港アクセス重視ホテル',
            criteria: ['送迎バスの発着場所と最終便', '荷物が多くても動きやすい導線', '翌朝の出発に無理のない立地'],
            tip: '空港・駅送迎を利用する際は、予約不要の定時便か事前連絡制かを必ず確認しておくと、到着後の待ち時間を減らせます。',
            targetLine: `移動ストレスを減らしたい方向け。`,
            cardBadge: 'アクセス良好・移動快適'
        };
    }
    if (slug.includes('business') || slug.includes('cospa') || slug.includes('sudomari') || slug.includes('cheap') || slug.includes('kirei') || slug.includes('stylish')) {
        return {
            themeName: '駅近・高コスパホテル',
            criteria: ['出口からの実際の徒歩分数', '周辺の大通りとコンビニ有無', '設備の清潔感と静音性'],
            tip: '「駅徒歩5分」と書かれていても、大きな駅は改札から出口まで5分以上かかることがあります。利用路線に近い出口を事前に確認するのがコツです。',
            targetLine: `立地と清潔感を両立したい方向け。`,
            cardBadge: '駅近・清潔・高コスパ'
        };
    }

    return {
        themeName: kw,
        criteria: ['最寄り駅からのアクセス', '館内設備の清潔感', '滞在目的に合う周辺環境'],
        tip: `${niche.cityName}はエリアによって夜の雰囲気や駅からの動線が異なります。荷物が多い日はエレベーター付きの駅出口を基準に選ぶと楽です。`,
        targetLine: `条件に合う宿を効率よく探したい方向け。`,
        cardBadge: kw.slice(0, 18)
    };
}

/**
 * テキストを句点（。）ごとに改行し、スマホで読みやすい短文に整形する
 * @param {string} text 対象テキスト
 * @returns {string}
 */
function formatLineBreaksByPeriod(text) {
    return text
        .replace(/。\s*/g, '。\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

/**
 * ホテルの特別説明文から簡潔な1フレーズを抽出する
 * @param {string} special 楽天APIのhotelSpecial
 * @returns {string}
 */
function extractShortSpecial(special) {
    if (!special) return '駅アクセスと清潔感のバランスが取れた一軒です。';
    const cleaned = special
        .replace(/【[^】]*】/g, '')
        .replace(/★|☆|◆|◇|■|□|▼|▽|●|○/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleaned) return '駅アクセスと清潔感のバランスが取れた一軒です。';
    const firstSentence = cleaned.split('。')[0];
    const clipped = firstSentence.length > 42 ? `${firstSentence.slice(0, 40)}…` : firstSentence;
    return `${clipped}。`;
}

/**
 * 推奨画像テーマと比較カード用テキスト案を生成する
 * @param {object} niche ニッチ設定
 * @param {object} hotel 宿情報
 * @param {object} theme テーマ情報
 * @returns {object}
 */
function buildImageRecommendation(niche, hotel, theme) {
    const pref = hotel.address1 || CITY_PREFECTURE_MAP[niche.city] || niche.cityName;
    const priceFormatted = `${Number(hotel.price).toLocaleString()}円〜`;
    return {
        imageTheme: `${niche.cityName}（${pref}）の風景写真（他都市の風景は使用不可）または「${hotel.name}」の公式外観・客室写真`,
        cardTitle: `${niche.cityName}｜${theme.themeName}`,
        cardSubtitle: `${hotel.name}（${pref}）`,
        cardSpecs: `評価★${hotel.reviewAverage || '4.0'} / 参考 ${priceFormatted} / ${theme.cardBadge}`
    };
}

/**
 * Gemini API失敗時または非利用時の3パターン静的フォールバック原稿を生成する
 * @param {string} patternType 'A' | 'B' | 'C'
 * @param {object} niche ニッチ設定
 * @param {object} hotel 宿情報
 * @param {string} nicheUrl 特設ページURL
 * @returns {{tweet1: string, tweet2: string}}
 */
function buildFallbackTweets(patternType, niche, hotel, nicheUrl) {
    const theme = resolveNicheTheme(niche);
    const priceStr = `${Number(hotel.price).toLocaleString()}円〜`;
    const ratingStr = hotel.reviewAverage ? Number(hotel.reviewAverage).toFixed(1) : '4.0';
    const prefOnly = hotel.address1 || CITY_PREFECTURE_MAP[niche.city] || '';
    const areaLabel = `${prefOnly}${hotel.address2 ? ' ' + hotel.address2 : ''}`.trim();
    const shortSpec = extractShortSpecial(hotel.special);
    const hashtag = `#${niche.cityName}旅行 #${niche.cityName}ホテル`;

    let tweet1 = '';
    let tweet2 = '';

    if (patternType === 'A') {
        tweet1 = [
            `${niche.cityName}の宿を価格だけで選ぶと「駅から遠い・設備が古い」と後悔しがち。`,
            `選ぶ時はこの3つだけ見ておくと失敗しにくいです。`,
            `・${theme.criteria[0]}`,
            `・${theme.criteria[1]}`,
            `・${theme.criteria[2]}`,
            `条件に合う厳選一覧はリプ欄👇 ${hashtag}`
        ].join('\n');

        const buildA2 = (area, spec) => [
            `🏨 ${hotel.name}（${area}）`,
            `評価★${ratingStr} / 参考 ${priceStr}`,
            ...(spec ? [spec] : []),
            `▼${niche.cityName}・${theme.themeName}の一覧`,
            nicheUrl
        ].join('\n');
        tweet2 = buildA2(areaLabel, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildA2(prefOnly, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildA2(prefOnly, '');
    } else if (patternType === 'B') {
        tweet1 = [
            `${niche.cityName}で宿を選ぶときの現地目線メモ。`,
            theme.tip,
            `移動のストレスを減らせる宿とエリアをリプ欄にまとめました👇 ${hashtag}`
        ].join('\n\n');

        const buildB2 = (area, spec) => [
            `この条件で動きやすいのが「${hotel.name}」（${area}）。`,
            `評価★${ratingStr}・参考 ${priceStr}。`,
            ...(spec ? [spec] : []),
            `▼詳細・他候補まとめ`,
            nicheUrl
        ].join('\n');
        tweet2 = buildB2(areaLabel, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildB2(prefOnly, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildB2(prefOnly, '');
    } else {
        // パターンC：ターゲット・予算・立地を1行目で明示し、句点ごとに改行
        const rawT1 = [
            `【${niche.cityName}】${theme.targetLine}参考${priceStr}前後で探すなら駅近・大通り沿いが安心です。`,
            `清潔感と動きやすさを基準に、評価★${ratingStr}クラスの宿を比較しました。`,
            `条件別の厳選リストはリプ欄から確認できます。`
        ].join('');
        tweet1 = `${formatLineBreaksByPeriod(rawT1)}\n${hashtag}`;

        const buildC2 = (area, spec) => [
            `🏨 ${hotel.name}`,
            `所在地：${area}`,
            `評価：★${ratingStr} / 参考：${priceStr}`,
            ...(spec ? [spec] : []),
            nicheUrl
        ].join('\n');
        tweet2 = buildC2(areaLabel, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildC2(prefOnly, shortSpec);
        if (countXPoints(tweet2) > 280) tweet2 = buildC2(prefOnly, '');
    }

    return { tweet1, tweet2 };
}

/**
 * Gemini APIを使用して3パターンの切り口に沿ったXスレッド原稿を生成する
 * @param {string} patternType 'A' | 'B' | 'C'
 * @param {object} niche ニッチ設定
 * @param {object} hotel 宿情報
 * @param {string} nicheUrl 特設ページURL
 * @returns {Promise<{tweet1: string, tweet2: string}|null>}
 */
async function generateXTweets(patternType, niche, hotel, nicheUrl) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    const theme = resolveNicheTheme(niche);
    const priceStr = `${Number(hotel.price).toLocaleString()}円〜`;
    const ratingStr = hotel.reviewAverage ? Number(hotel.reviewAverage).toFixed(1) : '4.0';
    const areaLabel = `${hotel.address1 || ''}${hotel.address2 ? ' ' + hotel.address2 : ''}`.trim();

    let patternInstruction = '';
    if (patternType === 'A') {
        patternInstruction = `
【今回使用する切り口：パターンA（失敗回避・比較リスト型）】
- 1投稿目（tweet1）:
  ・価格や見た目だけで選んだときのよくある失敗例を1行で示し、条件を絞って見るべき「3つの基準」（例：${theme.criteria.join('、')}）を簡潔な箇条書きで提示すること。
  ・最後は「条件に合う厳選一覧はリプ欄👇」で締め、ハッシュタグ「#${niche.cityName}旅行 #${niche.cityName}ホテル」を添えること。
  ・1投稿目に特定ホテル名は出さず、選び方の基準に集中すること。
- 2投稿目（tweet2）:
  ・該当テーマに一致する宿「${hotel.name}」（${areaLabel}）の具体スペック（評価★${ratingStr}・参考 ${priceStr}）と特徴を簡潔に紹介し、末尾に必ず特設ページURL（${nicheUrl}）を記載すること。`;
    } else if (patternType === 'B') {
        patternInstruction = `
【今回使用する切り口：パターンB（現地目線のワンポイントTips型）】
- 1投稿目（tweet1）:
  ・車なし移動、スーツケース持ちでの駅出口選び、夜の歩きやすさ、大浴場の混雑回避、EV充電設備の事前確認など、旅行者が実際に知りたい具体的な注意点・裏技を1つだけ簡潔・実直に伝えること。
  ・末尾にリプ欄への自然な誘導（「動きやすい宿はリプ欄👇」等）と「#${niche.cityName}旅行 #${niche.cityName}ホテル」を添えること。
- 2投稿目（tweet2）:
  ・その条件で動きやすい宿として「${hotel.name}」（${areaLabel}）を紹介し、評価★${ratingStr}・参考 ${priceStr}と簡潔な特徴、末尾に特設ページURL（${nicheUrl}）を記載すること。`;
    } else {
        patternInstruction = `
【今回使用する切り口：パターンC（ターゲット特化・具体スペック型）】
- 1投稿目（tweet1）:
  ・1行目でターゲット（例：女子一人旅、大浴場付き、出張・素泊まり等）と予算帯（参考 ${priceStr} 前後）および立地（${niche.cityName}・${areaLabel}周辺）を明確に打ち出すこと。
  ・スマホで読みやすいよう、必ず「句点（。）ごとに改行した短文構成」にすること。
  ・末尾に「#${niche.cityName}旅行 #${niche.cityName}ホテル」を添えること。
- 2投稿目（tweet2）:
  ・具体的な評価（★${ratingStr}）・参考価格（${priceStr}）・宿「${hotel.name}」の特徴を簡潔に記載し、末尾に特設ページURL（${nicheUrl}）を記載すること。`;
    }

    const prompt = `
あなたは日本のホテル・国内旅行に詳しい実務的な編集者です。
以下の情報をもとに、X（旧Twitter）に投稿するスレッド（親ツイートとリプライの2件）を日本語で作成してください。

【対象データ（事実のみを使用すること）】
都市名: ${niche.cityName}
都道府県（厳守）: ${hotel.address1}
所在地: ${areaLabel}
テーマ: ${theme.themeName}（${niche.keyword.replace(/安い|格安/g, '高コスパ')}）
特設ページURL: ${nicheUrl}

【ピックアップ宿（上記と同じ都道府県であることを確認済み）】
宿名: ${hotel.name}
参考価格: ${priceStr}
クチコミ評価: ★${ratingStr} / 5.0
特徴（API原文）: ${hotel.special || '記載なし'}

${patternInstruction}

【絶対厳守ルール・禁止事項】
1. 以下のボット感・宣伝感のある定型フレーズは**一切使用禁止**:
   「今日の宿選び」「絶対に失敗しない」「価格以上の感動」「ブックマーク推奨」「お探しですか？」「バグ級」「コスパ崩壊」「最安値」「格安」「安い」「ランキング」
2. 時候の挨拶やエッセイ調・ポエム調は禁止。読み手にとって実用的な情報だけを端的に書くこと。
3. 都道府県・都市名の矛盾は厳禁。必ず「${niche.cityName}（${hotel.address1}）」の宿として書くこと。
4. 絵文字は最小限（0〜2個程度）に抑え、落ち着いた人間味のあるトーンにすること。
5. 各ツイートはXの制限（日本語換算140文字＝280ポイント以内、URLを含む場合も余裕を持たせる）に必ず収めること。

【出力フォーマット】
プレーンなJSONオブジェクトのみを出力してください（Markdownコードブロック囲み不要）。
{
  "tweet1": "親ツイートの文章",
  "tweet2": "リプライツイートの文章"
}
`;

    try {
        const ai = new GoogleGenAI({ apiKey });
        const candidateModels = ['gemini-2.5-flash', 'gemini-2.0-flash'];
        for (const modelName of candidateModels) {
            try {
                const response = await ai.models.generateContent({
                    model: modelName,
                    contents: prompt,
                    config: {
                        responseMimeType: 'application/json'
                    }
                });

                const jsonText = response.text;
                const cleanedJson = jsonText.replace(/```json/g, '').replace(/```/g, '').trim();
                const parsedData = JSON.parse(cleanedJson);

                if (!parsedData.tweet1 || !parsedData.tweet2) continue;

                const forbidden1 = findForbiddenPhrase(parsedData.tweet1);
                const forbidden2 = findForbiddenPhrase(parsedData.tweet2);
                if (forbidden1 || forbidden2) {
                    console.warn(`[AI] Rejected output from ${modelName} due to forbidden phrase: ${forbidden1 || forbidden2}`);
                    continue;
                }

                if (!parsedData.tweet2.includes(nicheUrl)) {
                    console.warn(`[AI] Rejected output from ${modelName}: missing nicheUrl in tweet2`);
                    continue;
                }

                if (countXPoints(parsedData.tweet1) <= 280 && countXPoints(parsedData.tweet2) <= 280) {
                    return parsedData;
                }
                console.warn(`[AI] Rejected output from ${modelName}: exceeded X character limit`);
            } catch (modelErr) {
                console.warn(`[AI] Model ${modelName} failed (${modelErr.message}). Trying fallback...`);
            }
        }
    } catch (e) {
        console.error('Error generating tweets via Gemini:', e.message);
    }
    return null;
}

/**
 * 楽天APIからニッチ条件・都道府県と厳密に一致する宿リストを取得する
 * @param {object} niche ニッチ設定
 * @param {string} expectedPref 期待する都道府県名
 * @returns {Promise<Array>}
 */
async function fetchStrictHotelsForNiche(niche, expectedPref) {
    const url = 'https://openapi.rakuten.co.jp/engine/api/Travel/KeywordHotelSearch/20170426';
    const baseParams = {
        applicationId: RAKUTEN_APP_ID,
        accessKey: 'pk_5MWJwVdIjLhdoj7Zg1RriahaHY2JahwsKyl6c3KDRkG',
        affiliateId: RAKUTEN_AFFILIATE_ID,
        format: 'json',
        keyword: niche.searchParams.keyword,
        hits: 30
    };

    const minReview = (niche.filters && niche.filters.minReview) ? niche.filters.minReview : 3.5;
    const fallbackReview = (niche.fallbackFilters && niche.fallbackFilters.minReview) ? niche.fallbackFilters.minReview : 3.0;

    // 1. プライマリキーワード + 厳格都道府県フィルタ
    let hotels = await fetchRakutenApi(url, baseParams, minReview, 'standard', 15, expectedPref);
    if (!hotels || hotels.length === 0) {
        hotels = await fetchRakutenApi(url, baseParams, fallbackReview, 'standard', 15, expectedPref);
    }

    // 2. extraKeywordsフォールバック（必ず expectedPref を維持）
    if ((!hotels || hotels.length === 0) && niche.searchParams && Array.isArray(niche.searchParams.extraKeywords)) {
        for (const extraKw of niche.searchParams.extraKeywords) {
            const extraParams = { ...baseParams, keyword: extraKw };
            hotels = await fetchRakutenApi(url, extraParams, minReview, 'standard', 15, expectedPref);
            if (!hotels || hotels.length === 0) {
                hotels = await fetchRakutenApi(url, extraParams, fallbackReview, 'standard', 15, expectedPref);
            }
            if (hotels && hotels.length > 0) break;
        }
    }

    // 3. 強い設備要件（EV充電・大浴場・朝食・送迎）が無い一般ニッチのみ、同都道府県内での都市名検索を許可
    //    ※ 絶対に expectedPref を null にしない（他県混入を完全に防止）
    const isStrictFacilityNiche = Boolean(
        niche.isEv ||
        (niche.slug && (
            niche.slug.includes('ev-charge') ||
            niche.slug.includes('daiyokujo') ||
            niche.slug.includes('onsen') ||
            niche.slug.includes('breakfast') ||
            niche.slug.includes('sogei')
        ))
    );

    if ((!hotels || hotels.length === 0) && !isStrictFacilityNiche) {
        const cityParams = { ...baseParams, keyword: niche.cityName };
        hotels = await fetchRakutenApi(url, cityParams, 3.5, 'standard', 15, expectedPref);
        if (!hotels || hotels.length === 0) {
            hotels = await fetchRakutenApi(url, cityParams, 3.0, 'standard', 15, expectedPref);
        }
    }

    if (!hotels || hotels.length === 0) return [];

    // 最終二重検証：都道府県・除外施設チェック
    return hotels.filter(h => isHotelStrictlyValid(h, niche, expectedPref));
}

async function run(options = {}) {
    const isDryRun = Boolean(
        options.dryRun ||
        process.argv.includes('--dry-run') ||
        process.env.DRY_RUN === 'true'
    );

    console.log(`Generating daily X post drafts (V3 Strict Match & 3-Pattern Rotation)...${isDryRun ? ' [DRY RUN MODE]' : ''}`);

    const configPath = path.join(__dirname, 'niche_config.json');
    const niches = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const nicheKeys = Object.keys(niches);

    // 実行環境のタイムゾーン（UTC等）に依存せず、常に日本時間（Asia/Tokyo）の日付とエポック日数を取得
    const jst = getJstDateParts();
    const epochDays = jst.epochDays;

    const dateStr = `${jst.jpMonthDay}投稿分`;
    console.log(`[JST Date] ${jst.jpDate} (${jst.isoDate}) -> ${dateStr} (epochDays: ${epochDays})`);
    let summaryMarkdown = `# 📝 X投稿用原稿：${dateStr}（${jst.jpDate} JST / Buffer用 - 4件一括生成）\n都道府県・テーマ・誘導先URLの厳密一致チェック済み／3パターンローテーション原稿です。Bufferの4つのキュー（7:00, 8:15, 9:30, 11:00）に順次セットしてください。\n\n`;

    const patternCycle = ['A', 'B', 'C'];
    let generatedCount = 0;
    const startOffset = (epochDays * 4) % nicheKeys.length;

    // 整合性チェックを通過した4件が揃うまで、日替わりオフセットから順に走査
    for (let step = 0; step < nicheKeys.length && generatedCount < 4; step++) {
        const selectedKey = nicheKeys[(startOffset + step) % nicheKeys.length];
        const niche = niches[selectedKey];
        const expectedPref = CITY_PREFECTURE_MAP[niche.city] || null;
        const nicheUrl = `${BASE_URL}/${niche.city}/${niche.slug}/`;

        console.log(`\n[Candidate ${step + 1}] Niche: ${selectedKey} (${niche.cityName} / 期待都道府県: ${expectedPref || '未定義'})`);

        // 1. マッピング・ページ実在検証
        if (!expectedPref) {
            console.warn(`[Validation Skip] CITY_PREFECTURE_MAP に ${niche.city} の定義がありません。スキップします。`);
            continue;
        }
        if (!verifyNichePageExists(niche)) {
            console.warn(`[Validation Skip] 誘導先ページが存在しません: ${nicheUrl}`);
            continue;
        }

        // 2. 厳格フィルタリングによる宿取得
        const hotels = await fetchStrictHotelsForNiche(niche, expectedPref);
        if (!hotels || hotels.length === 0) {
            console.log(`[Filter Skip] ${expectedPref} 内で条件に一致する宿が見つからないためスキップします。`);
            continue;
        }

        // 3. 30日以内の重複を除外して宿を選定
        const hotelExtractor = h => {
            if (h.hotelNo) {
                return {
                    hotelNo: parseInt(h.hotelNo, 10),
                    hotelName: h.name
                };
            }
            let decodedUrl = h.url || '';
            try { decodedUrl = decodeURIComponent(decodedUrl); } catch (e) {}
            const hotelNoMatch = decodedUrl.match(/HOTEL\/(\d+)\//);
            return {
                hotelNo: hotelNoMatch ? parseInt(hotelNoMatch[1], 10) : null,
                hotelName: h.name
            };
        };

        const selection = historyManager.selectHotelWithInterval(hotels, hotelExtractor, 30);
        const hotel = selection.selectedHotel || hotels[0];
        const extracted = hotelExtractor(hotel);

        // 最終アサーション：選定宿の都道府県が対象都市と100%一致すること
        if (!isHotelStrictlyValid(hotel, niche, expectedPref)) {
            console.error(`[Integrity Error] 選定宿の都道府県不一致を検知 (${hotel.name}: ${hotel.address1} !== ${expectedPref})。スキップします。`);
            continue;
        }

        const patternType = patternCycle[(epochDays + generatedCount) % patternCycle.length];
        const patternMeta = PATTERN_DEFINITIONS[patternType];
        const theme = resolveNicheTheme(niche);
        const imageRec = buildImageRecommendation(niche, hotel, theme);

        console.log(`[Verified] Hotel: ${extracted.hotelName} (${hotel.address1}) | Pattern: ${patternType} (${patternMeta.label}) | URL: ${nicheUrl}`);

        // API制限を回避するために待機（2件目以降かつGEMINI_API_KEY設定時のみ）
        if (generatedCount > 0 && process.env.GEMINI_API_KEY) {
            console.log('Waiting 15 seconds to avoid rate limits...');
            await new Promise(resolve => setTimeout(resolve, 15000));
        }

        // 4. AI生成（失敗または禁止ワード検出時は新3パターン静的テンプレートへ）
        const aiTweets = await generateXTweets(patternType, niche, hotel, nicheUrl);
        let tweet1 = '';
        let tweet2 = '';

        if (aiTweets) {
            console.log(`[AI] ✅ Pattern ${patternType} tweets generated by Gemini!`);
            tweet1 = aiTweets.tweet1;
            tweet2 = aiTweets.tweet2;
        } else {
            console.log(`[Fallback] Using static Pattern ${patternType} template.`);
            const fallback = buildFallbackTweets(patternType, niche, hotel, nicheUrl);
            tweet1 = fallback.tweet1;
            tweet2 = fallback.tweet2;
        }

        // 投稿原稿を履歴に記録（DRY RUN時はファイル保存をスキップ）
        if (!isDryRun) {
            historyManager.recordPost({
                hotelNo: extracted.hotelNo,
                hotelName: extracted.hotelName,
                category: 'x_post'
            });
        } else {
            console.log(`[DRY RUN] Skipping history recording for: ${extracted.hotelName} (hotelNo: ${extracted.hotelNo})`);
        }

        generatedCount++;

        summaryMarkdown += `---

## 投稿 ${generatedCount}：${niche.cityName}（パターン${patternType}：${patternMeta.label}）
- **対象都道府県チェック**: ${hotel.address1}（一致OK）
- **選定ホテル**: ${hotel.name}（評価★${hotel.reviewAverage || '4.0'} / 参考 ${Number(hotel.price).toLocaleString()}円〜）
- **リンク先URL**: ${nicheUrl}
- **推奨画像テーマ**: ${imageRec.imageTheme}
- **比較カード画像用テキスト案**:
  - 見出し: \`${imageRec.cardTitle}\`
  - サブ: \`${imageRec.cardSubtitle}\`
  - スペック: \`${imageRec.cardSpecs}\`

### 【1投稿目（親ツイート）】
\`\`\`text
${tweet1}
\`\`\`
*(文字数目安: 約 ${Math.ceil(countXPoints(tweet1) / 2)} 文字 / 140文字以内 / ${countXPoints(tweet1)}pt)*

### 【2投稿目（リプライ）】
\`\`\`text
${tweet2}
\`\`\`
*(文字数目安: 約 ${Math.ceil(countXPoints(tweet2) / 2)} 文字 / ${countXPoints(tweet2)}pt)*

`;
    }

    summaryMarkdown += `> [!TIP]\n> **Bufferでのコツ**: 「Create Post」で1つ目の文章を入力した後、右下の「Add thread item」を押すと連投が作成できます。\n`;

    if (generatedCount === 0) {
        throw new Error('整合性チェックを通過した候補ホテルが0件だったため、X投稿原稿を生成できませんでした。');
    }

    if (process.env.GITHUB_STEP_SUMMARY) {
        fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown, 'utf8');
        console.log(`✅ GitHub Step Summary に ${generatedCount} 件の原稿（${dateStr}）を出力しました。`);
    } else {
        console.log(summaryMarkdown);
    }
}

if (require.main === module) {
    run().catch(err => {
        console.error('Fatal Error in post_to_x.js:', err);
        process.exit(1);
    });
}

module.exports = {
    run,
    countXPoints,
    findForbiddenPhrase,
    isHotelStrictlyValid,
    buildFallbackTweets
};
