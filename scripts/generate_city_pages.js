try { require('dotenv').config(); } catch (e) { /* dotenvが無い環境（CI等）では無視 */ }
const axios = require('axios');
const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');
const { detectEvCharging } = require('./ev_detector');

const RAKUTEN_APP_ID = 'ecc263bd-2573-4a88-933e-159e08ff4fff';
const RAKUTEN_AFFILIATE_ID = '047ad0f1.183c70cf.047ad0f2.1e4c3769';

const TEMPLATE_PATH = path.join(__dirname, 'themes/city_template.html');

const CITIES = [
    { name: '東京', en: 'tokyo',   middle: 'tokyo',   small: 'tokyo',   detail: 'A', baseStation: '東京', bgImage: "url('../bg_tokyo_new.jpg'), url('../bg_tokyo_new.jpg')" },
    { name: '大阪', en: 'osaka',   middle: 'osaka',   small: 'shi',     detail: 'D', baseStation: '大阪・梅田', bgImage: "url('../bg_osaka_new.jpg'), url('../bg_osaka_new.jpg')" },
    { name: '京都', en: 'kyoto',   middle: 'kyoto',   small: 'shi',     detail: 'B', baseStation: '京都', bgImage: "url('../bg_kyoto_new.jpg'), url('../bg_kyoto_new.jpg')" },
    { name: '札幌', en: 'sapporo', middle: 'hokkaido', small: 'sapporo', detail: 'B', baseStation: '札幌', bgImage: "url('../bg_sapporo_new.jpg'), url('../bg_sapporo_new.jpg')" },
    { name: '沖縄', en: 'okinawa', middle: 'okinawa', small: 'nahashi', detail: '', baseStation: '那覇空港', bgImage: "url('../bg_okinawa_new.jpg'), url('../bg_okinawa_new.jpg')" },
    { name: '福岡', en: 'fukuoka', middle: 'hukuoka', small: 'fukuoka', detail: '', baseStation: '博多', bgImage: "url('../bg_fukuoka_new.jpg')" },
    { name: '金沢', en: 'kanazawa', middle: 'ishikawa', small: 'kanazawa', detail: '', baseStation: '金沢', bgImage: "url('../bg_kanazawa_new.jpg')" }
];

const CITY_BG_FILENAME = {
    tokyo: "bg_tokyo_new.jpg",
    osaka: "bg_osaka_new.jpg",
    kyoto: "bg_kyoto_new.jpg",
    sapporo: "bg_sapporo_new.jpg",
    okinawa: "bg_okinawa_new.jpg",
    fukuoka: "bg_fukuoka_new.jpg",
    kanazawa: "bg_kanazawa_new.jpg"
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// 楽天APIの429エラーを回避するためのディレイ付き通信クライアント
async function fetchRakutenAPI(url, params) {
    let retries = 3;
    while (retries > 0) {
        try {
            await sleep(1500); // 1.5秒のウェイトを強制的に挟む（レート制限回避）
            const response = await axios.get(url, {
                params,
                headers: {
                    'Referer': 'https://tabi-plan.org/',
                    'Origin': 'https://tabi-plan.org'
                }
            });
            return response.data;
        } catch (error) {
            if (error.response && error.response.status === 404) {
                return { hotels: [] };
            }
            console.error(`API Error: ${error.message}. Retries remaining: ${retries - 1}`);
            retries--;
            if (retries === 0) throw error;
            await sleep(3000); // リトライ時は3秒待つ
        }
    }
}

// 楽天APIのアクセス情報から駅名と徒歩・車時間を抽出（生産管理アプローチによる規格化）
function extractAccessInfo(accessText) {
    if (!accessText) return { text: '好アクセス（詳細はページ内へ）', icon: 'fa-location-dot' };
    
    // パターン1: 〇〇駅から徒歩〇分
    const walkMatch = accessText.match(/([^、。]*?駅(?:.*?口)?)[^\d]*徒歩[^\d]*(\d+)分/);
    if (walkMatch) {
        let station = walkMatch[1].replace(/^(?:【.*?】|JR|ＪＲ|地下鉄|私鉄|メトロ)/, '').trim();
        if (station.length > 10) station = station.substring(0, 10) + '...';
        return { text: `${station} 徒歩${walkMatch[2]}分`, icon: 'fa-walking' };
    }
    
    // パターン2: 〇〇空港/駅から車で〇分
    const carMatch = accessText.match(/([^、。]*?(?:空港|駅|IC|ＩＣ))[^\d]*(?:車|タクシー)[^\d]*(\d+)分/);
    if (carMatch) {
        let place = carMatch[1].trim();
        if (place.length > 10) place = place.substring(0, 10) + '...';
        return { text: `${place} 車で${carMatch[2]}分`, icon: 'fa-car' };
    }
    
    return { text: '好アクセス（詳細はページ内へ）', icon: 'fa-location-dot' };
}

// 住所や品質基準による厳格なフィルタ
function filterHotels(hotels, cityName) {
    if (!hotels) return [];
    return hotels.filter(h => {
        const info = h.hotel[0].hotelBasicInfo;
        
        // 1. 住所フィルタ
        if (cityName) {
            const addr = (info.address1 || '') + (info.address2 || '');
            if (!addr.includes(cityName)) return false;
        }

        // 2. ¥1 バグや異常な低価格を除外 (1000円未満を除外)
        if (!info.hotelMinCharge || parseInt(info.hotelMinCharge, 10) < 3000) return false;

        // 3. レビュー点数と件数での足切り (3.5点未満、または口コミ5件未満を除外)
        if (!info.reviewAverage || info.reviewAverage < 3.5) return false;
        if (!info.reviewCount || info.reviewCount < 5) return false;

        // 4. 民泊・ホステル・ゲストハウスの除外
        const name = (info.hotelName || '').toLowerCase();
        if (name.includes('民泊') || name.includes('ホステル') || name.includes('ゲストハウス') || name.includes('キャビン') || name.includes('bnb')) {
            return false;
        }

        return true;
    });
}

// ホテルの静的HTMLカードレンダリング
function renderHotelCards(hotels, city) {
    if (!hotels || hotels.length === 0) {
        return '<p class="error-message">ただいま、対象のプランがございません。時間をおいて再度お試しください。</p>';
    }

    let html = '';
    const baseStation = city.baseStation;
    const limit = Math.min(hotels.length, 10); // 各タブ最大10件静的書き出し

    for (let i = 0; i < limit; i++) {
        const info = hotels[i].hotel[0].hotelBasicInfo;
        const priceLabel = info.hotelMinCharge ? Number(info.hotelMinCharge).toLocaleString() : '---';
        const targetUrl = `https://hb.afl.rakuten.co.jp/hgc/${RAKUTEN_AFFILIATE_ID}/?pc=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${info.hotelNo}%2F${info.hotelNo}.html&m=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${info.hotelNo}%2F${info.hotelNo}.html`;
        const imageUrl = info.hotelImageUrl || 'https://via.placeholder.com/400x300/1e293b/94a3b8?text=No+Image';
        const reviewAvg = info.reviewAverage ? Number(info.reviewAverage).toFixed(2) : '---';
        const reviewCount = info.reviewCount || 0;

        let starsHtml = '';
        if (info.reviewAverage) {
            const score = parseFloat(info.reviewAverage);
            for (let s = 1; s <= 5; s++) {
                if (score >= s) starsHtml += '<i class="fa-solid fa-star" style="color: #fbbf24;"></i>';
                else if (score >= s - 0.5) starsHtml += '<i class="fa-solid fa-star-half-stroke" style="color: #fbbf24;"></i>';
                else starsHtml += '<i class="fa-regular fa-star" style="color: #94a3b8;"></i>';
            }
        } else {
            starsHtml = '<span style="color: #94a3b8; font-size: 0.85rem;">評価なし</span>';
        }

        const transit = extractAccessInfo(info.access);
        const isEv = detectEvCharging(info).hasEv;
        const evBadgeHtml = isEv
            ? '<span class="transit-badge ev-badge" style="background: #ecfdf5; color: #059669; border: 1px solid #10b981; font-weight: 700;"><i class="fa-solid fa-bolt"></i> EV充電設備あり</span>'
            : '';

        html += `
                <div class="hotel-card">
                    <div class="rank-badge">${i + 1}</div>
                    <div class="hotel-image-wrapper">
                        <img src="${imageUrl}" alt="${info.hotelName}" class="hotel-image" loading="lazy">
                        <div class="rakuten-credit">Rakuten Travel</div>
                    </div>
                    <div class="hotel-content">
                        <h4 class="hotel-title">${info.hotelName}</h4>
                        <div class="hotel-address"><i class="fa-solid fa-location-dot"></i> <span>${info.address1}${info.address2}</span></div>
                        <div style="display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 0.8rem;">
                            <span class="transit-badge"><i class="fas ${transit.icon}"></i> ${transit.text}</span>
                            ${evBadgeHtml}
                        </div>
                        <div style="margin-top: auto; display: flex; flex-direction: column; gap: 4px;">
                              <div class="hotel-price" style="margin-top: 0; white-space: nowrap;"><span style="font-size: 0.85rem">参考価格:</span> <span class="price-amount" style="font-size: 1.05rem;">¥${priceLabel}</span><span style="font-size: 0.85rem">〜/泊</span></div>
                              <div style="font-size: 0.7rem; color: #888; line-height: 1.2;">（※日程やプランにより変動します）</div>
                          </div>
                        <div class="review-widget"><div class="review-stars">${starsHtml}</div><div class="review-score">${reviewAvg !== '---' ? reviewAvg : ''}</div><div class="review-count">(${reviewCount}件の口コミ)</div></div>
                        <div class="booking-button-container">
                            <div class="booking-microcopy">＼ 楽天ポイントが貯まる・使える ／</div>
                            <a href="${targetUrl}" target="_blank" rel="sponsored noopener noreferrer" class="booking-button" data-hotel-name="${info.hotelName}" data-category="${city.en}">空室状況と料金をチェック</a>
                        </div>
                    </div>
                </div>`;
    }
    return html;
}

// Gemini API を使用して、都市ごとのオリジナルコラムを生成する
async function generateCityAIContent(city) {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        console.warn("Warning: GEMINI_API_KEY is not defined. Using fallback metadata.");
        return {
            metaDescription: `${city.name}の格安プラン・おすすめホテルと観光地情報を毎日自動更新！旅費を節約してお得に楽しむためのトラベルガイド。`,
            heroTitle: `次の旅を、\n${city.name}の中心から。`,
            heroSubtitle: `日本の魅力的な都市、${city.name}。最安プランから高級ホテルまで、本日の注目情報を網羅。`,
            articleHtml: `<h3>${city.name}の魅力溢れる旅</h3><p>${city.name}は、観光・グルメ・文化などあらゆる魅力が詰まった都市です。本ガイドではおすすめの厳選宿と、コストを抑えて楽しむための観光情報を紹介します。</p>`
        };
    }

    try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `
以下の都市に関する旅行予約・観光ガイド用の、魅力的かつSEOに最適化されたオリジナルの大長編解説コラム（日本語）を生成してください。

都市名: ${city.name} (英語名: ${city.en})

【出力フォーマット】
以下のJSONフォーマット（プレーンなJSONオブジェクトのみ、Markdownの\`\`\`json等のコードブロック囲みは不要）で出力してください。

{
  "metaDescription": "120文字〜140文字程度で、検索エンジン向けに都市の魅力を要約した紹介文。",
  "heroTitle": "次の旅を、\\n${city.name}の中心から。",
  "heroSubtitle": "ヒーローセクションに表示する、その都市を表現した魅力的で洗練された紹介文（2〜3文程度）。",
  "articleHtml": "【下記の構成に従ったHTMLコンテンツ】"
}

【articleHtmlの生成ルール - 必ず守ること】
1. <h3>タグと複数の<p>タグで構成する。1つのセクション内に<p>タグを2〜4個に分けて記述すること（1つの<p>の文字数は100〜200文字程度）
2. 1つの<p>に大量のテキストを詰め込まないこと。「。」で改行の区切りとして<p>を分けること
3. 構成は以下の5セクションとする：
   - <h3>${city.name}の魅力と、旅のコンセプト</h3>（<p>を2〜3個、各100文字前後）
   - <h3>予算を抑えて賢く楽しむ、${city.name}滞在の秘訣</h3>（<p>を2〜3個、具体的な節約術）
   - <h3>エリアで選ぶ、${city.name}の滞在拠点と賢い移動戦略</h3>（<p>を3〜4個、各エリアの特徴を<strong>エリア名：</strong>で始めて解説）
   - <h3>${city.name}でしか出会えない、絶品ローカルグルメ</h3>（<p>を2〜3個、名物料理とエリア）
   - <h3>旅をもっと豊かに、${city.name}ならではの非日常体験</h3>（<p>を2個、締めくくりの文章）
4. 合計文字数は1,500〜2,000文字を目標とする
5. <strong>スポット名</strong>のように、具体的な地名・店名・駅名を太字で強調すること
`;


        const response = await ai.models.generateContent({
            model: 'gemini-3.5-flash',
            contents: prompt,
            config: {
                responseMimeType: 'application/json'
            }
        });

        const jsonText = response.text;
        const cleanedJson = jsonText.replace(/\`\`\`json/g, '').replace(/\`\`\`/g, '').trim();
        return JSON.parse(cleanedJson);
    } catch (e) {
        console.error(`Error generating AI content for ${city.name}:`, e);
        return null;
    }
}

// あらかじめ Git から抽出したクリーンな静的都市データ（Budget Guide & Gateways）をロードして使用する
const STATIC_DATA_PATH = path.join(__dirname, 'city_static_data.json');
let cityStaticData = {};
try {
    cityStaticData = JSON.parse(fs.readFileSync(STATIC_DATA_PATH, 'utf8'));
    console.log(`✅ 静的都市データ（Budget Guide & Gateways）を正常にロードしました。`);
} catch (e) {
    console.error(`⚠️ 静的都市データのロードに失敗しました: ${e.message}`);
}

async function run() {
    console.log('Starting static generation for city pages...');

    let templateHtml = fs.readFileSync(TEMPLATE_PATH, 'utf8');

    // SEOオーバーライド設定のロード
    const overridesPath = path.join(__dirname, 'seo_overrides.json');
    let seoOverrides = {};
    if (fs.existsSync(overridesPath)) {
        try {
            seoOverrides = JSON.parse(fs.readFileSync(overridesPath, 'utf8'));
            console.log(`✅ SEOオーバーライド設定をロードしました (${Object.keys(seoOverrides).length}件)`);
        } catch (e) {
            console.error(`⚠️ seo_overrides.json のパースエラー: ${e.message}`);
        }
    }

    // ニッチページ設定のロード
    const nicheConfigPath = path.join(__dirname, 'niche_config.json');
    let nicheConfig = {};
    if (fs.existsSync(nicheConfigPath)) {
        try {
            nicheConfig = JSON.parse(fs.readFileSync(nicheConfigPath, 'utf8'));
            console.log(`✅ ニッチページ設定をロードしました`);
        } catch (e) {
            console.error(`⚠️ niche_config.json のパースエラー: ${e.message}`);
        }
    }

    for (const city of CITIES) {
        console.log(`\n========================================\nProcessing city: ${city.name} (${city.en})\n========================================`);

        // 1. ロードした静的データから観光ガイド・アクセス情報を取得
        const cityData = cityStaticData[city.en] || {};
        const budgetGuide = cityData.budgetGuide || '<p>観光・お食事情報は現在準備中です。</p>';
        const gateways = cityData.gateways || '<p>アクセス情報は現在準備中です。</p>';

        // 2. 楽天APIから5カテゴリの宿情報を取得
        console.log('Fetching hotel data from Rakuten API...');
        
        // パラメータ
        const baseParams = {
            applicationId: RAKUTEN_APP_ID,
            accessKey: 'pk_5MWJwVdIjLhdoj7Zg1RriahaHY2JahwsKyl6c3KDRkG',
            affiliateId: RAKUTEN_AFFILIATE_ID,
            format: 'json',
            largeClassCode: 'japan',
            middleClassCode: city.middle,
            smallClassCode: city.small
        };
        if (city.detail) {
            baseParams.detailClassCode = city.detail;
        }

        // A. 最安値
        console.log('- Fetching deals...');
        const dealsData = await fetchRakutenAPI('https://openapi.rakuten.co.jp/engine/api/Travel/SimpleHotelSearch/20170426', {
            ...baseParams,
            sort: 'standard'
        });

        // B. レディース
        console.log('- Fetching ladies...');
        const ladiesData = await fetchRakutenAPI('https://openapi.rakuten.co.jp/engine/api/Travel/KeywordHotelSearch/20170426', {
            ...baseParams,
            keyword: 'レディース',
            minCharge: 3500
        });

        // C. カップル
        console.log('- Fetching couple...');
        const coupleData = await fetchRakutenAPI('https://openapi.rakuten.co.jp/engine/api/Travel/KeywordHotelSearch/20170426', {
            ...baseParams,
            keyword: `${city.name} カップル`,
            minCharge: 5000
        });

        // D. 高級宿
        console.log('- Fetching luxury...');
        const luxuryData = await fetchRakutenAPI('https://openapi.rakuten.co.jp/engine/api/Travel/SimpleHotelSearch/20170426', {
            ...baseParams,
            sort: '-roomCharge'
        });

        // E. 駅チカ
        console.log('- Fetching station...');
        const stationData = await fetchRakutenAPI('https://openapi.rakuten.co.jp/engine/api/Travel/KeywordHotelSearch/20170426', {
            ...baseParams,
            keyword: '駅近'
        });

        // フィルタ処理
        let filterName = city.name + '市';
        if (city.en === 'tokyo') filterName = '東京都';
        if (city.en === 'okinawa') filterName = '那覇市';

        const hotelsDeals = filterHotels(dealsData?.hotels, filterName);
        const hotelsLadies = filterHotels(ladiesData?.hotels, filterName);
        const hotelsCouple = filterHotels(coupleData?.hotels, filterName);
        const hotelsLuxury = filterHotels(luxuryData?.hotels, filterName);
        const hotelsStation = filterHotels(stationData?.hotels, filterName);

        // カードHTML組み立て
        const hotelsDealsFiltered = hotelsDeals.filter(h => parseInt(h.hotel[0].hotelBasicInfo.hotelMinCharge, 10) >= 3000);
        const hotelsLadiesFiltered = hotelsLadies.filter(h => parseInt(h.hotel[0].hotelBasicInfo.hotelMinCharge, 10) >= 3000);
        const hotelsCoupleFiltered = hotelsCouple.filter(h => parseInt(h.hotel[0].hotelBasicInfo.hotelMinCharge, 10) >= 3000);
        const hotelsLuxuryFiltered = hotelsLuxury.filter(h => parseInt(h.hotel[0].hotelBasicInfo.hotelMinCharge, 10) >= 3000);
        const hotelsStationFiltered = hotelsStation.filter(h => parseInt(h.hotel[0].hotelBasicInfo.hotelMinCharge, 10) >= 3000);

        const htmlDeals = renderHotelCards(hotelsDealsFiltered, city);
        const htmlLadies = renderHotelCards(hotelsLadiesFiltered, city);
        const htmlCouple = renderHotelCards(hotelsCoupleFiltered, city);
        const htmlLuxury = renderHotelCards(hotelsLuxuryFiltered, city);
        const htmlStation = renderHotelCards(hotelsStationFiltered, city);
        // 3. Gemini APIでコラムやメタタグ生成
        console.log('Generating AI Guide Content from Gemini...');
        const aiContent = await generateCityAIContent(city);

        // SEOタイトルとメタディスクリプションの決定 (オーバーライド優先)
        const pageKey = `/${city.en}/`;
        let pageTitle = `${city.name}の宿泊・観光ガイド：おすすめホテル & 0円スポット | ${city.name} Premium Stays`;
        let metaDescription = aiContent?.metaDescription || `${city.name}の格安プラン・おすすめホテルと観光地情報を毎日自動更新！`;

        if (seoOverrides[pageKey]) {
            console.log(`🎯 [SEO適用] 都市 ${city.name} に対してお宝SEOメタデータを適用します:`);
            console.log(`   - タイトル: ${seoOverrides[pageKey].title}`);
            console.log(`   - 説明: ${seoOverrides[pageKey].metaDescription}`);
            pageTitle = seoOverrides[pageKey].title;
            metaDescription = seoOverrides[pageKey].metaDescription;
        }

        // 4. JSON-LD（観光地＆ホテルリスト構造化データ）の構築
        const allFeaturedHotels = [...hotelsDealsFiltered.slice(0, 5), ...hotelsLuxuryFiltered.slice(0, 5)];
        const itemListElement = allFeaturedHotels.map((h, index) => {
            const info = h.hotel[0].hotelBasicInfo;
            const targetUrl = `https://hb.afl.rakuten.co.jp/hgc/${RAKUTEN_AFFILIATE_ID}/?pc=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${info.hotelNo}%2F${info.hotelNo}.html&m=https%3A%2F%2Ftravel.rakuten.co.jp%2FHOTEL%2F${info.hotelNo}%2F${info.hotelNo}.html`;
            return {
                "@type": "ListItem",
                "position": index + 1,
                "item": {
                    "@type": "Hotel",
                    "name": info.hotelName,
                    "image": info.hotelImageUrl,
                    "address": {
                        "@type": "PostalAddress",
                        "addressRegion": info.address1 || "",
                        "streetAddress": info.address2 || "",
                        "addressCountry": "JP"
                    },
                    "url": targetUrl
                }
            };
        });

        const jsonLd = {
            "@context": "https://schema.org",
            "@graph": [
                {
                    "@type": "TouristDestination",
                    "name": `${city.name} / ${city.en.toUpperCase()}`,
                    "description": metaDescription,
                    "touristType": ["Sightseeing", "Gourmet", "Hotels"],
                    "url": `https://tabi-plan.org/${city.en}/`
                },
                {
                    "@type": "ItemList",
                    "name": `${city.name}の厳選・格安おすすめホテル一覧`,
                    "numberOfItems": itemListElement.length,
                    "itemListElement": itemListElement
                }
            ]
        };
        const jsonLdString = `<script type="application/ld+json">\n${JSON.stringify(jsonLd, null, 2)}\n</script>`;

        // 5. テンプレートへマージ
        const now = new Date();
        const jstDate = new Intl.DateTimeFormat('ja-JP', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit',
            timeZone: 'Asia/Tokyo'
        }).format(now);

        let finalHtml = templateHtml;

        // 英語版都市ページが存在する場合は相互 hreflang と専用言語切替リンクを出力
        const citiesEnPath = path.join(__dirname, '../data/cities_en.json');
        let citiesEn = {};
        if (fs.existsSync(citiesEnPath)) {
            try { citiesEn = JSON.parse(fs.readFileSync(citiesEnPath, 'utf8')); } catch (e) {}
        }
        const hasEnCity = Boolean(citiesEn[city.en]);

        // ニッチページへのリンク生成（英語版ガイドとの相互導線も併設）
        let nicheLinksHtml = '';
        const cityNiches = Object.values(nicheConfig).filter(n => n.city === city.en);
        if (cityNiches.length > 0 || hasEnCity) {
            const links = cityNiches.map(n => `<a href="${n.slug}/" class="booking-button" style="display:inline-block; margin: 0.5rem; background: #FFFFFF; color: #555577; border: 1px solid rgba(144, 180, 206, 0.4); box-shadow: 0 4px 15px rgba(144, 180, 206, 0.1);">${n.keyword} <i class="fa-solid fa-chevron-right" style="font-size: 0.8rem;"></i></a>`).join('');
            const enGuideBtn = hasEnCity
                ? `<a href="../en/${city.en}/" hreflang="en" class="booking-button" style="display:inline-block; margin: 0.5rem; background: #eff6ff; color: #1d4ed8; border: 1px solid #93c5fd; box-shadow: 0 4px 15px rgba(37, 99, 235, 0.1);"><i class="fa-solid fa-globe"></i> English Guide for ${city.en.toUpperCase()} <i class="fa-solid fa-chevron-right" style="font-size: 0.8rem;"></i></a>`
                : '';
            nicheLinksHtml = `
        <section id="niche-links" class="hotels-section" style="background-color: var(--bg-color); border-top: 1px solid rgba(144, 180, 206, 0.2);">
            <div class="container">
                <div class="section-header">
                    <h3 class="section-title">Niche Collections</h3>
                    <p class="section-subtitle">${city.name}の条件別おすすめホテル特集</p>
                </div>
                <div style="text-align: center;">
                    ${links}${enGuideBtn}
                </div>
            </div>
        </section>`;
        }
        const hreflangTags = hasEnCity
            ? `<link rel="alternate" hreflang="ja" href="https://tabi-plan.org/${city.en}/">\n    <link rel="alternate" hreflang="en" href="https://tabi-plan.org/en/${city.en}/">\n    <link rel="alternate" hreflang="x-default" href="https://tabi-plan.org/en/${city.en}/">`
            : '';
        const enSwitchHref = hasEnCity ? `../en/${city.en}/` : '../en/';
        const enSwitchMobile = `<a href="${enSwitchHref}" hreflang="en" class="lang-switch-btn lang-switch-mobile" title="English Guide"><i class="fa-solid fa-globe"></i> EN</a>`;
        const enSwitchDrawer = `<a href="${enSwitchHref}" hreflang="en" class="lang-switch-drawer" title="English Guide"><i class="fa-solid fa-globe"></i> English Site (EN)</a>`;
        const enSwitchLink = `<a href="${enSwitchHref}" hreflang="en" class="lang-switch-btn lang-switch-pc" title="English Guide"><i class="fa-solid fa-globe"></i> EN</a>`;

        const data = {
            '{{CITY_NAME}}': city.name,
            '{{CITY_EN}}': city.en,
            '{{HREFLANG_TAGS}}': hreflangTags,
            '{{EN_SWITCH_MOBILE}}': enSwitchMobile,
            '{{EN_SWITCH_DRAWER}}': enSwitchDrawer,
            '{{EN_SWITCH_LINK}}': enSwitchLink,
            '{{HERO_BG_IMAGE}}': city.bgImage,
            '{{OG_IMAGE}}': `https://tabi-plan.org/${CITY_BG_FILENAME[city.en]}`,
            '{{PAGE_TITLE}}': pageTitle,
            '{{META_DESCRIPTION}}': metaDescription,
            '{{JSON_LD}}': jsonLdString,
            '{{HERO_TITLE}}': (aiContent?.heroTitle || `次の旅を、\n${city.name}の中心から。`).replace(/\n/g, '<br>'),
            '{{HERO_SUBTITLE}}': aiContent?.heroSubtitle || '',
            '{{CITY_GUIDE_SECTION}}': aiContent && aiContent.articleHtml ? `
        <!-- AI生成 長文オリジナル観光コラムセクション -->
        <section id="city-guide-article" class="hotels-section" style="padding-top: 0; background: transparent;">
            <div class="container">
                <div class="glass-container city-guide-column" style="padding: 3rem; line-height: 1.8;">
                    ${aiContent.articleHtml}
                </div>
            </div>
        </section>` : '',
            '{{HOTELS_DEALS}}': htmlDeals,
            '{{HOTELS_LADIES}}': htmlLadies,
            '{{HOTELS_COUPLE}}': htmlCouple,
            '{{HOTELS_LUXURY}}': htmlLuxury,
            '{{HOTELS_STATION}}': htmlStation,
            '{{BUDGET_GUIDE_CONTENT}}': budgetGuide,
            '{{GATEWAY_CONTENT}}': gateways,
            '{{NICHE_LINKS_SECTION}}': nicheLinksHtml,
            '{{UPDATE_TIME}}': jstDate
        };

        for (const [key, value] of Object.entries(data)) {
            finalHtml = finalHtml.split(key).join(value);
        }

        // 保存ディレクトリの存在確認
        const outputDir = path.join(__dirname, `../${city.en}`);
        if (!fs.existsSync(outputDir)) {
            fs.mkdirSync(outputDir, { recursive: true });
        }

        const outputPath = path.join(outputDir, 'index.html');
        fs.writeFileSync(outputPath, finalHtml);
        console.log(`SUCCESS: Generated city page for ${city.name} at: ${city.en}/index.html`);

        // サイトマップの都市ページ lastmod を更新
        const sitemapPath = path.join(__dirname, '../sitemap.xml');
        if (fs.existsSync(sitemapPath)) {
            let sitemapXml = fs.readFileSync(sitemapPath, 'utf8');
            const todayStr = jstDate.split(' ')[0].replace(/\//g, '-');
            const cityUrl = `https://tabi-plan.org/${city.en}/`;
            const escapedUrl = cityUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
            const locRegex = new RegExp(`(<loc>${escapedUrl}<\\/loc>\\s*<lastmod>)[^<]+(<\\/lastmod>)`);
            if (locRegex.test(sitemapXml)) {
                sitemapXml = sitemapXml.replace(locRegex, `$1${todayStr}$2`);
                fs.writeFileSync(sitemapPath, sitemapXml, 'utf8');
            }
        }
    }

    console.log('\n========================================\nALL CITY PAGES GENERATED SUCCESSFULLY!\n========================================');
}

run().catch(err => {
    console.error('Fatal Error during city page generation:', err);
    process.exit(1);
});
