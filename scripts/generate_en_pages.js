const fs = require('fs');
const path = require('path');

const BASE_URL = 'https://tabi-plan.org';
const PUBLIC_ROOT = path.resolve(__dirname, '..');
const EN_OUTPUT_ROOT = path.join(PUBLIC_ROOT, 'en');
const SITEMAP_PATH = path.join(PUBLIC_ROOT, 'sitemap.xml');

// 既存の特集ガイド用JSON（互換維持）
const EN_HOTELS_PATH = path.join(__dirname, 'en_hotels.json');
const EN_GUIDES_PATH = path.join(__dirname, 'en_guides_config.json');

// 新設：英語版都市別ガイド・ホテル専用データ（data/ 配下）
const DATA_HOTELS_EN_PATH = path.join(PUBLIC_ROOT, 'data/hotels_en.json');
const DATA_CITIES_EN_PATH = path.join(PUBLIC_ROOT, 'data/cities_en.json');

const EN_GUIDE_TEMPLATE_PATH = path.join(__dirname, 'themes/en_guide_template.html');
const HEADER_EN_PATH = path.join(__dirname, 'themes/partials/header_en.html');
const FOOTER_EN_PATH = path.join(__dirname, 'themes/partials/footer_en.html');

/**
 * 外資OTAボタンのブランドカラー・表示ラベル定義
 */
const OTA_BUTTON_STYLES = {
    booking: {
        label: 'Check on Booking.com',
        bgColor: '#003580',
        textColor: '#ffffff',
        border: 'none',
        icon: 'fa-solid fa-hotel'
    },
    agoda: {
        label: 'Check on Agoda',
        bgColor: '#E12D2D',
        textColor: '#ffffff',
        border: 'none',
        isPrimary: true,
        icon: 'fa-solid fa-tag'
    },
    tripcom: {
        label: 'Check on Trip.com',
        bgColor: '#eff6ff',
        textColor: '#1d4ed8',
        border: '1.5px solid #287DFA',
        icon: 'fa-solid fa-suitcase-rolling'
    },
    rakuten_en: {
        label: 'Check on Rakuten Travel',
        bgColor: '#fff1f2',
        textColor: '#be123c',
        border: '1.5px solid #BF0000',
        icon: 'fa-solid fa-torii-gate'
    },
    expedia: {
        label: 'Check on Expedia',
        bgColor: '#00355F',
        textColor: '#FFCB00',
        border: 'none',
        icon: 'fa-solid fa-plane-departure'
    }
};

/**
 * URLパスを正規化する（先頭と末尾のスラッシュを保証、二重スラッシュを除去）
 */
function normalizeUrlPath(rawPath) {
    if (!rawPath || typeof rawPath !== 'string') return '/';
    const trimmed = rawPath.trim().replace(/^\/+|\/+$/g, '');
    return trimmed ? `/${trimmed}/` : '/';
}

/**
 * 英語専用の共通パーツ（header_en.html / footer_en.html）を読み込む
 */
function loadEnPartials() {
    if (!fs.existsSync(HEADER_EN_PATH) || !fs.existsSync(FOOTER_EN_PATH)) {
        throw new Error('[Partial Error] header_en.html または footer_en.html が見つかりません。');
    }
    return {
        headerTemplate: fs.readFileSync(HEADER_EN_PATH, 'utf8'),
        footerHtml: fs.readFileSync(FOOTER_EN_PATH, 'utf8')
    };
}

/**
 * 英語ページ用の canonical および hreflang（ja / en / x-default）メタタグを生成する
 * - jaEquivalentPath が存在する場合: canonical + hreflang="ja" + hreflang="en" + hreflang="x-default"
 * - jaEquivalentPath が null または空の場合: 自己参照 canonical のみを出力
 */
function buildEnSeoMetaTags(enPath, jaEquivalentPath) {
    const normalizedEnPath = normalizeUrlPath(enPath);
    const canonicalUrl = `${BASE_URL}${normalizedEnPath}`;

    const tags = [
        `<link rel="canonical" href="${canonicalUrl}">`
    ];

    if (jaEquivalentPath && typeof jaEquivalentPath === 'string' && jaEquivalentPath.trim() !== '') {
        const normalizedJaPath = normalizeUrlPath(jaEquivalentPath);
        const jaUrl = `${BASE_URL}${normalizedJaPath}`;

        tags.push(`<link rel="alternate" hreflang="ja" href="${jaUrl}">`);
        tags.push(`<link rel="alternate" hreflang="en" href="${canonicalUrl}">`);
        tags.push(`<link rel="alternate" hreflang="x-default" href="${canonicalUrl}">`);
    }

    return {
        canonicalUrl,
        metaTagsHtml: tags.join('\n    ')
    };
}

/**
 * 出力先が必ず /en/ 配下であることを保証してHTMLファイルを書き出す（日本語ページの上書き防止ガード）
 */
function writeEnHtmlSafely(relativeEnPath, htmlContent) {
    const cleanRelPath = (relativeEnPath || '').replace(/^\/+|\/+$/g, '');
    const targetDir = cleanRelPath ? path.resolve(EN_OUTPUT_ROOT, cleanRelPath) : EN_OUTPUT_ROOT;

    if (targetDir !== EN_OUTPUT_ROOT && !targetDir.startsWith(EN_OUTPUT_ROOT + path.sep)) {
        throw new Error(`[Security/SEO Guard] 出力先が /en/ 配下ではありません: ${targetDir}`);
    }

    if (!/<html\b[^>]*\blang=["']en["'][^>]*>/i.test(htmlContent)) {
        throw new Error(`[SEO Guard] 英語ページに <html lang="en"> が設定されていません: ${cleanRelPath || '/'}`);
    }

    if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
    }

    const outputFile = path.join(targetDir, 'index.html');
    fs.writeFileSync(outputFile, htmlContent, 'utf8');
    console.log(`✅ Generated EN page -> /en/${cleanRelPath ? cleanRelPath + '/' : ''}index.html`);
}

/**
 * 共通レイアウト（ヘッダー・フッター・SEOタグ）を適用してHTMLを完成させる汎用レンダラー
 */
function renderEnPage({ enPath, jaEquivalentPath, title, metaDescription, ogType, ogImage, heroBgImage, mainContentHtml }) {
    const templateHtml = fs.readFileSync(EN_GUIDE_TEMPLATE_PATH, 'utf8');
    const { headerTemplate, footerHtml } = loadEnPartials();
    const { canonicalUrl, metaTagsHtml } = buildEnSeoMetaTags(enPath, jaEquivalentPath);

    const jaSwitchUrl = (jaEquivalentPath && typeof jaEquivalentPath === 'string' && jaEquivalentPath.trim() !== '')
        ? normalizeUrlPath(jaEquivalentPath)
        : '/';
    const headerHtml = headerTemplate.split('{{JA_SWITCH_URL}}').join(jaSwitchUrl);

    const replacements = {
        '{{SEO_META_TAGS}}': metaTagsHtml,
        '{{CANONICAL_URL}}': canonicalUrl,
        '{{PAGE_TITLE}}': title,
        '{{META_DESCRIPTION}}': metaDescription || '',
        '{{OG_TYPE}}': ogType || 'article',
        '{{OG_IMAGE}}': ogImage || `${BASE_URL}/bg_tokyo_new.jpg`,
        '{{HERO_BG_IMAGE}}': heroBgImage || "url('/bg_tokyo_new.jpg')",
        '{{HEADER}}': headerHtml,
        '{{MAIN_CONTENT}}': mainContentHtml || '',
        '{{FOOTER}}': footerHtml
    };

    let finalHtml = templateHtml;
    for (const [token, value] of Object.entries(replacements)) {
        finalHtml = finalHtml.split(token).join(value);
    }

    return finalHtml;
}

/**
 * OTAボタン配列からHTMLを生成する共通ヘルパー
 * @param {Array<{provider: string, url: string}>} linkEntries
 */
function renderOtaButtonList(linkEntries) {
    const validLinks = (linkEntries || []).filter(item => item && typeof item.url === 'string' && item.url.trim() !== '');
    if (validLinks.length === 0) {
        return `<p style="font-size: 0.85rem; color: #64748b; margin: 1rem 0 0;">Availability links updating soon.</p>`;
    }

    const buttonsHtml = validLinks.map(({ provider, url }) => {
        const style = OTA_BUTTON_STYLES[provider] || {
            label: `Check on ${provider}`,
            bgColor: '#334155',
            textColor: '#ffffff',
            border: 'none',
            icon: 'fa-solid fa-arrow-up-right-from-square'
        };

        const shadow = style.isPrimary
            ? '0 4px 12px rgba(225, 45, 45, 0.28)'
            : '0 2px 6px rgba(15, 23, 42, 0.08)';

        return `
            <a href="${url}"
               rel="nofollow sponsored noopener"
               target="_blank"
               style="flex: 1 1 170px; display: inline-flex; align-items: center; justify-content: center; gap: 0.5rem; min-height: 46px; padding: 0.7rem 1rem; background-color: ${style.bgColor}; color: ${style.textColor}; border: ${style.border || 'none'}; border-radius: 8px; font-weight: 700; font-size: 0.9rem; text-decoration: none; box-shadow: ${shadow}; transition: opacity 0.2s;">
                <i class="${style.icon}"></i>
                <span>${style.label}</span>
                <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 0.72rem; opacity: 0.85;"></i>
            </a>`;
    }).join('');

    return `
        <div class="en-ota-buttons" style="display: flex; flex-wrap: wrap; gap: 0.75rem; margin-top: 1.25rem;">
            ${buttonsHtml}
        </div>
        <p style="font-size: 0.78rem; color: #64748b; margin: 0.65rem 0 0; line-height: 1.45;">
            Prices and availability vary by date. Clicking will redirect to our partner booking site.
        </p>`;
}

/**
 * enabled: true かつ有効なURLを持つOTAボタンHTMLを生成する（特集ガイド用）
 */
function renderOtaButtons(otaLinks) {
    if (!otaLinks || typeof otaLinks !== 'object') return '';
    const entries = Object.entries(otaLinks)
        .filter(([, cfg]) => cfg && cfg.enabled === true && typeof cfg.url === 'string' && cfg.url.trim() !== '')
        .map(([provider, cfg]) => ({ provider, url: cfg.url }));
    return renderOtaButtonList(entries);
}

/**
 * 1件分の英語ホテルカードHTMLを生成する（en_hotels.json スキーマ用・画像非使用スペック比較UI）
 */
function renderHotelCard(hotel) {
    const en = hotel.en || {};
    const rating = hotel.rating || {};
    const priceEst = en.priceEstimate || {};

    const highlightsHtml = Array.isArray(en.highlights) && en.highlights.length > 0
        ? `<div style="display: flex; flex-wrap: wrap; gap: 0.45rem; margin: 0.85rem 0;">
            ${en.highlights.map(tag => `<span style="background: rgba(144, 180, 206, 0.18); color: #1e293b; font-size: 0.78rem; font-weight: 600; padding: 0.25rem 0.6rem; border-radius: 999px;">${tag}</span>`).join('')}
           </div>`
        : '';

    const priceHtml = priceEst.minJpy
        ? `<div style="font-size: 0.95rem; font-weight: 700; color: #dc2626;">
            From ¥${Number(priceEst.minJpy).toLocaleString()}
            ${priceEst.approxUsd ? `<span style="font-size: 0.82rem; color: #475569; font-weight: 500;"> (approx. $${priceEst.approxUsd}/night)</span>` : ''}
           </div>`
        : '';

    const ratingHtml = rating.score
        ? `<div style="font-size: 0.88rem; font-weight: 700; color: #d97706;">
            <i class="fa-solid fa-star"></i> ${rating.score}
            ${rating.reviewCount ? `<span style="color: #64748b; font-weight: 400;">(${Number(rating.reviewCount).toLocaleString()} reviews)</span>` : ''}
           </div>`
        : '';

    const otaButtonsHtml = renderOtaButtons(hotel.otaLinks);

    return `
        <article class="glass-container en-hotel-card" style="padding: 1.5rem; border-top: 4px solid #3b82f6; display: flex; flex-direction: column; text-align: left;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.65rem;">
                <span style="font-size: 0.78rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #2563eb; background: #eff6ff; padding: 0.25rem 0.6rem; border-radius: 6px;">
                    <i class="fa-solid fa-location-dot"></i> ${hotel.area || hotel.city || 'Japan'}
                </span>
                ${ratingHtml}
            </div>

            <h3 style="font-size: 1.28rem; font-weight: 800; color: #0f172a; margin: 0 0 0.45rem; line-height: 1.35;">
                ${en.name || hotel.id}
            </h3>

            ${en.catchcopy ? `<p style="font-size: 0.9rem; font-weight: 600; color: #334155; margin: 0 0 0.75rem; line-height: 1.5;">${en.catchcopy}</p>` : ''}

            <div style="background: rgba(248, 250, 252, 0.9); border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 8px; padding: 0.75rem 0.9rem; margin-bottom: 0.75rem; display: flex; flex-direction: column; gap: 0.35rem;">
                ${en.access ? `<div style="font-size: 0.85rem; font-weight: 600; color: #0f172a;"><i class="fa-solid fa-train" style="color: #0284c7; margin-right: 0.35rem;"></i> ${en.access}</div>` : ''}
                ${priceHtml}
            </div>

            ${highlightsHtml}

            <p style="font-size: 0.94rem; color: #334155; line-height: 1.7; margin: 0.4rem 0 0; flex: 1;">
                ${en.description || ''}
            </p>

            ${otaButtonsHtml}
        </article>`;
}

/**
 * data/hotels_en.json スキーマ用の英語都市別ホテルカードHTMLを生成する
 * - 画像は一切使用せず、タイポグラフィ・駅徒歩・エリアバッジ・スペック比較UIで構成
 * - agoda_url / tripcom_url / rakuten_en_url の差し替えで自動反映
 */
function renderCityHotelCard(hotel) {
    const targetsHtml = Array.isArray(hotel.targets) && hotel.targets.length > 0
        ? `<div style="display: flex; flex-wrap: wrap; gap: 0.4rem; margin-bottom: 0.65rem;">
            ${hotel.targets.map(t => `<span style="background: #e0f2fe; color: #0369a1; font-size: 0.74rem; font-weight: 700; padding: 0.2rem 0.55rem; border-radius: 4px;">${t}</span>`).join('')}
           </div>`
        : '';

    const highlightsHtml = Array.isArray(hotel.highlights) && hotel.highlights.length > 0
        ? `<ul style="padding-left: 1.2rem; margin: 0.85rem 0; font-size: 0.88rem; color: #334155; line-height: 1.6;">
            ${hotel.highlights.map(item => `<li style="margin-bottom: 0.25rem;">${item}</li>`).join('')}
           </ul>`
        : '';

    const walkSpec = hotel.station && hotel.walk_minutes !== undefined
        ? `<div style="font-size: 0.86rem; font-weight: 700; color: #0f172a;">
            <i class="fa-solid fa-person-walking" style="color: #0284c7; margin-right: 0.35rem;"></i> ${hotel.walk_minutes} min walk from ${hotel.station}
           </div>`
        : '';

    const priceSpec = hotel.price_from_jpy
        ? `<div style="font-size: 0.95rem; font-weight: 800; color: #dc2626;">
            Est. From ¥${Number(hotel.price_from_jpy).toLocaleString()}
            ${hotel.price_from_usd ? `<span style="font-size: 0.82rem; color: #475569; font-weight: 500;"> (approx. $${hotel.price_from_usd}/night)</span>` : ''}
           </div>`
        : '';

    const ratingHtml = hotel.rating
        ? `<div style="font-size: 0.88rem; font-weight: 700; color: #d97706;">
            <i class="fa-solid fa-star"></i> ${hotel.rating}
            ${hotel.review_count ? `<span style="color: #64748b; font-weight: 400;">(${Number(hotel.review_count).toLocaleString()} reviews)</span>` : ''}
           </div>`
        : '';

    const otaButtonsHtml = renderOtaButtonList([
        { provider: 'agoda', url: hotel.agoda_url },
        { provider: 'tripcom', url: hotel.tripcom_url },
        { provider: 'rakuten_en', url: hotel.rakuten_en_url }
    ]);

    return `
        <article class="glass-container en-hotel-card" style="padding: 1.5rem; border-top: 4px solid #0284c7; display: flex; flex-direction: column; text-align: left;">
            <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 0.5rem; margin-bottom: 0.6rem;">
                <span style="font-size: 0.76rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: #2563eb; background: #eff6ff; padding: 0.25rem 0.6rem; border-radius: 6px;">
                    <i class="fa-solid fa-location-dot"></i> ${hotel.area || hotel.city}
                </span>
                ${ratingHtml}
            </div>

            ${targetsHtml}

            <h3 style="font-size: 1.28rem; font-weight: 800; color: #0f172a; margin: 0 0 0.65rem; line-height: 1.35;">
                ${hotel.name_en}
            </h3>

            <div style="background: rgba(248, 250, 252, 0.9); border: 1px solid rgba(148, 163, 184, 0.25); border-radius: 8px; padding: 0.75rem 0.9rem; margin-bottom: 0.75rem; display: flex; flex-direction: column; gap: 0.35rem;">
                ${walkSpec}
                ${priceSpec}
            </div>

            <p style="font-size: 0.92rem; color: #334155; line-height: 1.65; margin: 0;">
                ${hotel.description_en || ''}
            </p>

            ${highlightsHtml}
            <div style="margin-top: auto;">
                ${otaButtonsHtml}
            </div>
        </article>`;
}

/**
 * トップページ（/en/）に表示する公開済みガイド一覧カードHTMLを生成する
 */
function buildEnGuidesGridHtml() {
    if (!fs.existsSync(EN_GUIDES_PATH)) return '';
    const guidesConfig = JSON.parse(fs.readFileSync(EN_GUIDES_PATH, 'utf8'));

    const cards = Object.entries(guidesConfig).map(([key, guide]) => {
        const slug = guide.slug || key;
        const title = guide.hero?.h1 || guide.seo?.title || slug;
        const subtitle = guide.hero?.subtitle || guide.seo?.metaDescription || '';
        const cityLabel = (guide.city || 'Japan').toUpperCase();

        return `
            <a href="/en/guides/${slug}/" class="glass-container" style="display: block; padding: 1.5rem; text-decoration: none; color: inherit; text-align: left; transition: transform 0.2s;">
                <span style="display: inline-block; font-size: 0.75rem; font-weight: 700; color: #3b82f6; letter-spacing: 0.06em; margin-bottom: 0.5rem;">
                    ${cityLabel} GUIDE
                </span>
                <h3 style="font-size: 1.15rem; font-weight: 800; color: #0f172a; margin: 0 0 0.5rem; line-height: 1.4;">${title}</h3>
                <p style="font-size: 0.9rem; color: #475569; line-height: 1.6; margin: 0 0 1rem;">${subtitle}</p>
                <span style="font-size: 0.88rem; font-weight: 700; color: #0284c7;">
                    Read Guide <i class="fa-solid fa-arrow-right"></i>
                </span>
            </a>`;
    }).join('');

    return cards || '<p style="color: #475569;">New city hotel guides are coming soon.</p>';
}

/**
 * トップページ（/en/）の都市別カードHTMLを生成する
 * 公開済みの都市（data/cities_en.json に存在）は /en/[city]/ へ直接リンクする
 */
function buildEnDestinationsGridHtml() {
    const citiesData = fs.existsSync(DATA_CITIES_EN_PATH)
        ? JSON.parse(fs.readFileSync(DATA_CITIES_EN_PATH, 'utf8'))
        : {};

    const destinations = [
        { slug: 'fukuoka', name: 'Fukuoka', areas: 'Hakata Station, Tenjin & Nakasu', fallbackHref: '/en/fukuoka/' },
        { slug: 'tokyo', name: 'Tokyo', areas: 'Shinjuku, Shibuya, Tokyo Station & Akihabara', fallbackHref: '/en/guides/tokyo-clean-station-hotels/' },
        { slug: 'kyoto', name: 'Kyoto', areas: 'Kyoto Station, Shijo-Kawaramachi & Gion', fallbackHref: '/en/guides/kyoto-central-value-hotels/' },
        { slug: 'osaka', name: 'Osaka', areas: 'Namba, Shinsaibashi & Tennoji', fallbackHref: '/en/osaka/' },
        { slug: 'kanazawa', name: 'Kanazawa', areas: 'Kanazawa Station, Kenrokuen & Omicho Market', fallbackHref: '/en/kanazawa/' },
        { slug: 'kumamoto', name: 'Kumamoto', areas: 'Kumamoto Station, Castle & Sakuramachi', fallbackHref: '/en/kumamoto/' },
        { slug: 'oita', name: 'Oita (Beppu & Yufuin)', areas: 'Beppu Station, Yufuin & Onsen', fallbackHref: '/en/oita/' },
        { slug: 'nagasaki', name: 'Nagasaki', areas: 'Nagasaki Station, Chinatown & Shianbashi', fallbackHref: '/en/nagasaki/' },
        { slug: 'kagoshima', name: 'Kagoshima', areas: 'Kagoshima-Chuo, Tenmonkan & Sakurajima', fallbackHref: '/en/kagoshima/' },
        { slug: 'miyazaki', name: 'Miyazaki', areas: 'Miyazaki Station, Tachibana-dori & Aoshima', fallbackHref: '/en/miyazaki/' },
        { slug: 'saga', name: 'Saga', areas: 'Saga Station, Ureshino Onsen & Karatsu', fallbackHref: '/en/saga/' }
    ];

    return destinations.map(dest => {
        const isPublishedCity = Boolean(citiesData[dest.slug]);
        const href = isPublishedCity ? `/en/${dest.slug}/` : dest.fallbackHref;
        const badge = isPublishedCity
            ? `<span style="display: inline-block; margin-top: 0.75rem; font-size: 0.8rem; font-weight: 700; color: #0284c7;">Explore City Guide <i class="fa-solid fa-arrow-right"></i></span>`
            : '';

        return `
            <a href="${href}" class="glass-container" style="padding: 1.25rem; text-decoration: none; color: inherit; text-align: left; display: flex; flex-direction: column; justify-content: space-between;">
                <div>
                    <h3 style="margin: 0 0 0.35rem; color: #0f172a;">${dest.name}</h3>
                    <p style="margin: 0; font-size: 0.88rem; color: #475569; line-height: 1.5;">${dest.areas}</p>
                </div>
                ${badge}
            </a>`;
    }).join('');
}

/**
 * 本番用アフィリエイトディープリンクか判定する（仮URLや空文字を除外）
 * @param {string} url URL文字列
 * @returns {boolean}
 */
function isValidEnAffiliateUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const trimmed = url.trim();
    if (!trimmed.startsWith('https://')) return false;
    if (trimmed === 'https://www.agoda.com/' || trimmed === 'https://www.trip.com/') return false;
    return true;
}

/**
 * JST基準の現在日付から決定論的に本日のピックアップホテル1軒を選出する
 * @returns {{hotel: object, cityObj: object, jstDateStr: string}|null}
 */
function selectDailyEnPickupHotel() {
    if (!fs.existsSync(DATA_HOTELS_EN_PATH) || !fs.existsSync(DATA_CITIES_EN_PATH)) {
        return null;
    }
    const hotelsData = JSON.parse(fs.readFileSync(DATA_HOTELS_EN_PATH, 'utf8'));
    const citiesData = JSON.parse(fs.readFileSync(DATA_CITIES_EN_PATH, 'utf8'));

    const allEligible = Object.values(hotelsData).filter(h =>
        h &&
        h.name_en &&
        h.city &&
        citiesData[h.city] &&
        (isValidEnAffiliateUrl(h.agoda_url) || isValidEnAffiliateUrl(h.tripcom_url))
    );

    if (allEligible.length === 0) return null;

    // 長期改修休館中のホテルは可能な限りピックアップ対象から除外
    const openHotels = allEligible.filter(h =>
        !(h.description_en || '').includes('Closed for major renovation')
    );
    const pool = openHotels.length > 0 ? openHotels : allEligible;

    // JST（UTC+9）の日付文字列（YYYY-MM-DD）および通算日数を算出
    const jstNow = new Date(Date.now() + 9 * 60 * 60 * 1000);
    const jstDateStr = jstNow.toISOString().slice(0, 10);
    const epochDays = Math.floor(Date.UTC(jstNow.getUTCFullYear(), jstNow.getUTCMonth(), jstNow.getUTCDate()) / 86400000);
    const selectedIndex = epochDays % pool.length;
    const hotel = pool[selectedIndex];

    console.log(`[EN Pickup] ${jstDateStr} (index ${selectedIndex}/${pool.length}): ${hotel.name_en} (${hotel.city})`);
    return {
        hotel,
        cityObj: citiesData[hotel.city],
        jstDateStr
    };
}

/**
 * 英語版トップページ用の「Today's Pickup」セクションHTMLを生成する
 * @returns {string}
 */
function buildEnDailyPickupHtml() {
    const picked = selectDailyEnPickupHotel();
    if (!picked) return '';

    const { hotel, cityObj, jstDateStr } = picked;
    const cityName = cityObj.name_en || hotel.city.toUpperCase();
    const cityShortName = cityName.split(' (')[0];
    const bgImage = (cityObj.hero && cityObj.hero.bg_image) ? cityObj.hero.bg_image : '/bg_tokyo_new.jpg';

    const fallbackDesc = Array.isArray(hotel.highlights) && hotel.highlights.length > 0
        ? hotel.highlights.slice(0, 2).join('. ') + '.'
        : `Clean, station-adjacent stay in ${cityShortName} curated for comfort, safety, and great value.`;
    const description = hotel.description_en || fallbackDesc;

    const specs = [];
    if (hotel.station) {
        const walkText = hotel.walk_minutes ? ` (${hotel.walk_minutes} min walk)` : '';
        specs.push(`<i class="fa-solid fa-train" style="color: #0284c7;"></i> ${hotel.station}${walkText}`);
    }
    if (hotel.rating) {
        specs.push(`<i class="fa-solid fa-star" style="color: #f59e0b;"></i> ${hotel.rating} / 5.0`);
    }
    if (hotel.price_from_jpy) {
        const usdStr = hotel.price_from_usd ? ` (~$${hotel.price_from_usd})` : '';
        specs.push(`<i class="fa-solid fa-tag" style="color: #10b981;"></i> From &yen;${Number(hotel.price_from_jpy).toLocaleString()}${usdStr}`);
    }

    const targetsHtml = Array.isArray(hotel.targets) && hotel.targets.length > 0
        ? hotel.targets.slice(0, 3).map(t => `<span style="background: #f1f5f9; color: #334155; font-size: 0.75rem; font-weight: 600; padding: 0.2rem 0.55rem; border-radius: 999px;">${t}</span>`).join('')
        : '';

    const agodaBtn = isValidEnAffiliateUrl(hotel.agoda_url)
        ? `<a href="${hotel.agoda_url}" target="_blank" rel="noopener noreferrer sponsored" style="display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.65rem 1.2rem; background: #E12D2D; color: #ffffff; border-radius: 8px; font-weight: 700; font-size: 0.9rem; text-decoration: none; box-shadow: 0 4px 12px rgba(225, 45, 45, 0.25);">Check Availability on Agoda <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 0.75rem;"></i></a>`
        : '';

    const tripBtn = isValidEnAffiliateUrl(hotel.tripcom_url)
        ? `<a href="${hotel.tripcom_url}" target="_blank" rel="noopener noreferrer sponsored" style="display: inline-flex; align-items: center; gap: 0.45rem; padding: 0.65rem 1.2rem; background: #eff6ff; color: #1d4ed8; border: 1.5px solid #287DFA; border-radius: 8px; font-weight: 700; font-size: 0.9rem; text-decoration: none;">Check on Trip.com <i class="fa-solid fa-arrow-up-right-from-square" style="font-size: 0.75rem;"></i></a>`
        : '';

    const guideBtn = `<a href="/en/${hotel.city}/" style="display: inline-flex; align-items: center; gap: 0.4rem; padding: 0.65rem 1.1rem; background: #f8fafc; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 8px; font-weight: 600; font-size: 0.88rem; text-decoration: none;">View ${cityShortName} Guide <i class="fa-solid fa-arrow-right" style="font-size: 0.75rem;"></i></a>`;

    return `
            <section id="pickup" class="en-pickup-section">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div style="display: flex; flex-wrap: wrap; align-items: flex-end; justify-content: space-between; gap: 0.5rem; margin-bottom: 1.15rem;">
                        <div>
                            <span style="display: inline-block; background: #90B4CE; color: #ffffff; padding: 0.22rem 0.75rem; border-radius: 4px; font-weight: 800; font-size: 0.72rem; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 0.45rem;">Today's Pickup</span>
                            <h2 style="font-size: 1.55rem; color: #0f172a; margin: 0;">Today's Featured Stay</h2>
                        </div>
                        <p style="margin: 0; font-size: 0.85rem; color: #64748b;">Daily curated pick (${jstDateStr} JST)</p>
                    </div>

                    <div class="en-pickup-card">
                        <div class="en-pickup-visual" style="background-image: url('${bgImage}');">
                            <div class="en-pickup-visual-inner">
                                <span style="display: inline-block; background: rgba(255,255,255,0.2); backdrop-filter: blur(6px); border: 1px solid rgba(255,255,255,0.35); color: #ffffff; font-size: 0.75rem; font-weight: 700; padding: 0.25rem 0.65rem; border-radius: 999px; margin-bottom: 0.55rem;">
                                    <i class="fa-solid fa-location-dot"></i> ${cityShortName}, Japan
                                </span>
                                <div style="font-size: 1.15rem; font-weight: 800; line-height: 1.35; text-shadow: 0 2px 8px rgba(0,0,0,0.45);">
                                    ${hotel.area || cityShortName}
                                </div>
                            </div>
                        </div>
                        <div class="en-pickup-info">
                            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem; margin-bottom: 0.6rem;">
                                <span style="font-size: 0.78rem; font-weight: 800; color: #0284c7; letter-spacing: 0.05em; text-transform: uppercase;">PICKUP - ${cityShortName}</span>
                                ${targetsHtml}
                            </div>
                            <h3 style="font-size: 1.35rem; font-weight: 800; color: #0f172a; margin: 0 0 0.7rem; line-height: 1.35;">${hotel.name_en}</h3>
                            <div style="display: flex; flex-wrap: wrap; gap: 0.6rem 1.1rem; font-size: 0.85rem; color: #334155; font-weight: 600; margin-bottom: 0.85rem;">
                                ${specs.map(s => `<span>${s}</span>`).join('')}
                            </div>
                            <p style="margin: 0; font-size: 0.94rem; color: #475569; line-height: 1.65;">${description}</p>
                            <div class="en-pickup-actions">
                                ${agodaBtn}
                                ${tripBtn}
                                ${guideBtn}
                            </div>
                        </div>
                    </div>
                </div>
            </section>`;
}

/**
 * 英語固定ページ（/en/, /en/about/, /en/privacy/）の定義一覧
 */
const STATIC_EN_PAGES = [
    {
        outputDir: '',
        enPath: '/en/',
        sitemapPriority: '0.9',
        sitemapChangefreq: 'weekly',
        ogType: 'website',
        title: 'Where to Stay in Japan: Best Clean & Value Hotels Near Stations | TABI-PLAN',
        metaDescription: 'Find handpicked, clean hotels near major stations in Tokyo, Kyoto, Osaka, Kanazawa & Kyushu. Compare top-rated value stays for solo travelers, couples, and families.',
        jaEquivalentPath: '/',
        heroBgImage: "url('/bg_tokyo_new.jpg')",
        getMainContentHtml: () => {
            const pickupHtml = buildEnDailyPickupHtml();
            const destinationsGridHtml = buildEnDestinationsGridHtml();
            const guidesGridHtml = buildEnGuidesGridHtml();
            return `
            <section class="niche-hero" style="padding: 8rem 5% 3.5rem; text-align: center;">
                <div class="container">
                    <h1 class="niche-title" style="margin-bottom: 1rem;">Find Your Ideal Stay in Japan</h1>
                    <p style="color: rgba(255,255,255,0.9); max-width: 720px; margin: 0 auto 2rem; font-size: 1.05rem; line-height: 1.7;">
                        Handpicked clean, safe, and station-adjacent hotels across Japan—curated with local insight for international travelers.
                    </p>
                    <div style="display: flex; justify-content: center; flex-wrap: wrap; gap: 0.75rem;">
                        <a href="#destinations" style="background: #ffffff; color: #0f172a; padding: 0.75rem 1.5rem; border-radius: 999px; font-weight: 700; text-decoration: none;">
                            Explore Destinations
                        </a>
                        <a href="#guides" style="background: rgba(255,255,255,0.18); color: #ffffff; border: 1px solid rgba(255,255,255,0.4); padding: 0.75rem 1.5rem; border-radius: 999px; font-weight: 600; text-decoration: none;">
                            Browse All Guides
                        </a>
                    </div>
                    <p style="font-size: 0.8rem; color: rgba(255,255,255,0.8); max-width: 720px; margin: 1.25rem auto 0; line-height: 1.5;">
                        Affiliate Disclosure: TABI-PLAN contains affiliate links. If you book through these links, we may earn a small commission at no extra cost to you.
                    </p>
                </div>
            </section>

            ${pickupHtml}

            <section id="destinations" style="padding: 1rem 0 2rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <h2 style="font-size: 1.4rem; color: #0f172a; margin-bottom: 1.25rem; text-align: left;">Popular Destinations in Japan</h2>
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 1rem;">
                        ${destinationsGridHtml}
                    </div>
                </div>
            </section>

            <section id="guides" style="padding: 1.5rem 0 4rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <h2 style="font-size: 1.4rem; color: #0f172a; margin-bottom: 1.25rem; text-align: left;">Featured Hotel Guides</h2>
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 1.25rem;">
                        ${guidesGridHtml}
                    </div>
                </div>
            </section>`;
        }
    },
    {
        outputDir: 'about',
        enPath: '/en/about/',
        sitemapPriority: '0.5',
        sitemapChangefreq: 'monthly',
        title: 'About Us | TABI-PLAN',
        metaDescription: 'About TABI-PLAN, an independent travel and hotel curation guide for visitors to Japan.',
        jaEquivalentPath: null,
        heroBgImage: "url('/bg_tokyo_new.jpg')",
        mainContentHtml: `
        <section class="niche-hero" style="padding: 7rem 5% 2.5rem; text-align: center;">
            <div class="container">
                <div class="breadcrumbs" style="max-width: 900px; margin: 0 auto 1.5rem; text-align: left; font-size: 0.85rem;">
                    <a href="/en/">Home</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                    <span>About Us</span>
                </div>
                <h1 class="niche-title" style="margin-bottom: 0.75rem;">About TABI-PLAN</h1>
                <p style="color: rgba(255,255,255,0.85); max-width: 720px; margin: 0 auto;">Independent Japan Hotel &amp; Travel Curation Guide</p>
            </div>
        </section>

        <section style="padding: 1rem 0 4rem;">
            <div class="container" style="max-width: 900px; padding: 0 15px;">
                <article class="glass-container" style="padding: 2rem; text-align: left; line-height: 1.75; font-size: 16px; color: #334155;">
                    <p style="margin-bottom: 1.5rem;">
                        Welcome to <strong>TABI-PLAN</strong> (<a href="https://tabi-plan.org/" style="color: #0284c7; text-decoration: none;">https://tabi-plan.org/</a>), an independent travel and hotel curation guide dedicated to helping travelers discover comfortable, convenient, and well-located accommodations across Japan.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">Our Mission</h2>
                    <p style="margin-bottom: 1.5rem;">
                        Planning a trip to Japan involves navigating thousands of hotel options, complex transit hubs, and varying local amenities. Our mission is to simplify accommodation research by curating reliable hotels based on practical criteria that matter most to travelers—such as station proximity, cleanliness, security, luggage convenience, and overall value.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">Curated by a Local Japanese Editor Based in Fukuoka, Kyushu</h2>
                    <p style="margin-bottom: 1rem;">
                        TABI-PLAN is independently operated by a Japanese travel planner based in <strong>Fukuoka, the vibrant gateway to Kyushu</strong>. Rather than relying on generic automated lists, we evaluate every destination—from major hubs like <strong>Tokyo, Kyoto, Osaka, and Kanazawa</strong> to <strong>Fukuoka and Kyushu</strong>—using first-hand local knowledge of Japan's rail networks and neighborhood layouts.
                    </p>
                    <ul style="padding-left: 1.5rem; margin: 0 0 1.5rem;">
                        <li style="margin-bottom: 0.6rem;"><strong>Station Exits &amp; Luggage-Friendly Routes:</strong> Japanese mega-stations can be confusing with heavy suitcases. We prioritize hotels with clear exit access, flat walking routes, and fast transfers from Shinkansen platforms and airports.</li>
                        <li style="margin-bottom: 0.6rem;"><strong>Authentic Comfort &amp; Peace of Mind:</strong> We look closely at features international travelers love—such as relaxing Japanese public baths (<em>onsen</em> or communal baths), separate soaking tubs, keycard elevator security, and ladies-only floors.</li>
                        <li style="margin-bottom: 0.6rem;"><strong>Zero Paid Rankings:</strong> Our hotel selections are never determined by advertising fees. Every stay is handpicked for genuine cleanliness, station convenience, and strong value for international visitors.</li>
                    </ul>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">What We Cover</h2>
                    <ul style="padding-left: 1.5rem; margin: 0 0 1.5rem;">
                        <li style="margin-bottom: 0.6rem;"><strong>Station-Front &amp; Transit-Friendly Hotels:</strong> Carefully selected accommodations near major bullet train (Shinkansen) hubs and subway stations in cities like Tokyo, Kyoto, Osaka, Fukuoka, and Sapporo.</li>
                        <li style="margin-bottom: 0.6rem;"><strong>Curated Area Guides:</strong> Neighborhood breakdowns designed for solo travelers, couples, families, and business visitors.</li>
                        <li style="margin-bottom: 0.6rem;"><strong>Practical Travel Insights:</strong> Clear highlights on room amenities, nearby dining and convenience stores, and access from major airports.</li>
                    </ul>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">Editorial Independence</h2>
                    <p style="margin-bottom: 1.5rem;">
                        All hotel selections and travel guides on TABI-PLAN are researched and compiled from a local perspective in Japan. While we participate in affiliate marketing programs to support the ongoing operation of this website, our editorial recommendations are based on location utility, guest convenience, and verified facility features.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">Contact Us</h2>
                    <p style="margin-bottom: 0.75rem;">
                        If you have questions regarding our travel guides, partnership inquiries, or website feedback, please reach out to us at:
                    </p>
                    <ul style="padding-left: 1.5rem; margin: 0;">
                        <li style="margin-bottom: 0.4rem;"><strong>Website:</strong> <a href="https://tabi-plan.org/" style="color: #0284c7; text-decoration: none;">https://tabi-plan.org/</a></li>
                        <li><strong>Email:</strong> <a href="mailto:tusakaz+tabi@gmail.com" style="color: #0284c7; text-decoration: none;">tusakaz+tabi@gmail.com</a></li>
                    </ul>
                </article>
            </div>
        </section>`
    },
    {
        outputDir: 'privacy',
        enPath: '/en/privacy/',
        sitemapPriority: '0.3',
        sitemapChangefreq: 'monthly',
        title: 'Privacy Policy & Affiliate Disclosure | TABI-PLAN',
        metaDescription: 'Privacy policy and affiliate disclosure for TABI-PLAN.',
        jaEquivalentPath: null,
        heroBgImage: "url('/bg_tokyo_new.jpg')",
        mainContentHtml: `
        <section class="niche-hero" style="padding: 7rem 5% 2.5rem; text-align: center;">
            <div class="container">
                <div class="breadcrumbs" style="max-width: 900px; margin: 0 auto 1.5rem; text-align: left; font-size: 0.85rem;">
                    <a href="/en/">Home</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                    <span>Privacy Policy &amp; Affiliate Disclosure</span>
                </div>
                <h1 class="niche-title" style="margin-bottom: 0.75rem;">Privacy Policy &amp; Affiliate Disclosure</h1>
                <p style="color: rgba(255,255,255,0.85); max-width: 720px; margin: 0 auto;">Transparency, Data Usage, and Partner Disclosures</p>
            </div>
        </section>

        <section style="padding: 1rem 0 4rem;">
            <div class="container" style="max-width: 900px; padding: 0 15px;">
                <article class="glass-container" style="padding: 2rem; text-align: left; line-height: 1.75; font-size: 16px; color: #334155;">
                    <p style="margin-bottom: 1rem;"><strong>Last Updated:</strong> November 2026</p>
                    <p style="margin-bottom: 1.5rem;">
                        At <strong>TABI-PLAN</strong> (<a href="https://tabi-plan.org/" style="color: #0284c7; text-decoration: none;">https://tabi-plan.org/</a>), we respect your privacy and are committed to transparency regarding how information is collected and how this website is funded.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">1. Affiliate Disclosure</h2>
                    <p style="margin-bottom: 1rem;">
                        TABI-PLAN participates in various affiliate marketing programs, including <strong>Impact.com, Booking.com, Agoda, Expedia, Trip.com, Awin</strong>, and other travel partner networks.
                    </p>
                    <p style="margin-bottom: 1.5rem;">
                        This means that some of the links to hotels, travel services, and booking platforms on this website are affiliate links. If you click on an affiliate link and complete a reservation or purchase, we may earn a small commission <strong>at no additional cost to you</strong>. These commissions help us maintain the site and continue providing free travel guides.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">2. Information We Collect</h2>
                    <p style="margin-bottom: 0.75rem;">
                        We do not require visitors to create an account or submit personal data to browse our guides. However, like most websites, we automatically collect certain non-personal technical data when you visit:
                    </p>
                    <ul style="padding-left: 1.5rem; margin: 0 0 1.5rem;">
                        <li style="margin-bottom: 0.5rem;">Browser type, device category, and operating system</li>
                        <li style="margin-bottom: 0.5rem;">Referring URLs, pages visited, and time spent on the site</li>
                        <li style="margin-bottom: 0.5rem;">General geographic location (country/city level) and IP address (anonymized where applicable)</li>
                    </ul>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">3. Cookies and Analytics</h2>
                    <p style="margin-bottom: 0.75rem;">
                        We use cookies and third-party analytics tools, such as <strong>Google Analytics</strong> and <strong>Google Search Console</strong>, to understand how visitors interact with our content and to improve site performance.
                    </p>
                    <ul style="padding-left: 1.5rem; margin: 0 0 1.5rem;">
                        <li style="margin-bottom: 0.5rem;"><strong>Affiliate Tracking Cookies:</strong> When you click an outbound booking link, our affiliate partners may place a cookie on your browser solely to attribute the referral if you make a booking within their tracking window.</li>
                        <li style="margin-bottom: 0.5rem;">You can disable or clear cookies at any time through your browser settings.</li>
                    </ul>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">4. Third-Party Websites</h2>
                    <p style="margin-bottom: 1.5rem;">
                        Our website contains links to external hotel booking platforms and travel service providers. Once you leave <code>tabi-plan.org</code>, your interactions and transactions are governed by the privacy policies and terms of service of those third-party websites. We do not collect or store any payment or reservation details.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">5. Your Privacy Rights</h2>
                    <p style="margin-bottom: 1.5rem;">
                        Depending on your region (including the EEA, UK, or California), you may have rights to request access to, correction of, or deletion of personal data collected via cookies. For any privacy-related inquiries, please contact us using the details below.
                    </p>

                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin: 1.75rem 0 0.75rem;">6. Contact Information</h2>
                    <p style="margin-bottom: 0.75rem;">
                        For questions regarding this Privacy Policy or our affiliate partnerships, please contact:
                    </p>
                    <ul style="padding-left: 1.5rem; margin: 0;">
                        <li style="margin-bottom: 0.4rem;"><strong>Site Name:</strong> TABI-PLAN</li>
                        <li style="margin-bottom: 0.4rem;"><strong>URL:</strong> <a href="https://tabi-plan.org/" style="color: #0284c7; text-decoration: none;">https://tabi-plan.org/</a></li>
                        <li><strong>Email:</strong> <a href="mailto:tusakaz+tabi@gmail.com" style="color: #0284c7; text-decoration: none;">tusakaz+tabi@gmail.com</a></li>
                    </ul>
                </article>
            </div>
        </section>`
    },
    {
        outputDir: 'guides',
        enPath: '/en/guides/',
        sitemapPriority: '0.8',
        sitemapChangefreq: 'weekly',
        title: 'Curated Japan Hotel Guides (Solo Female & Station Stays) | TABI-PLAN',
        metaDescription: 'Browse all curated English hotel guides across Japan—including safe solo female travel stays in Tokyo, Kyoto, Osaka, and Fukuoka.',
        jaEquivalentPath: '/',
        heroBgImage: "url('/bg_tokyo_new.jpg')",
        getMainContentHtml: () => {
            const guidesGridHtml = buildEnGuidesGridHtml();
            return `
            <section class="niche-hero" style="padding: 7rem 5% 2.5rem; text-align: center;">
                <div class="container">
                    <div class="breadcrumbs" style="max-width: 1100px; margin: 0 auto 1.5rem; text-align: left; font-size: 0.85rem;">
                        <a href="/en/">Home</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                        <span>All Hotel Guides</span>
                    </div>
                    <h1 class="niche-title" style="margin-bottom: 0.75rem;">Curated Japan Hotel Guides</h1>
                    <p style="color: rgba(255,255,255,0.9); max-width: 740px; margin: 0 auto;">
                        Practical, safety-focused hotel selections across Tokyo, Kyoto, Osaka, and Fukuoka—written from a local Japanese perspective.
                    </p>
                </div>
            </section>

            <section id="guides" style="padding: 2rem 0 4rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(290px, 1fr)); gap: 1.25rem;">
                        ${guidesGridHtml}
                    </div>
                </div>
            </section>`;
        }
    }
];

/**
 * 英語ページを sitemap.xml へ安全に追記または lastmod 更新する（既存日本語URLは変更しない）
 */
function updateSitemapForEnPages(entries) {
    if (!fs.existsSync(SITEMAP_PATH)) {
        console.warn('⚠️ sitemap.xml が見つからないため、サイトマップ更新をスキップします。');
        return;
    }

    let sitemapXml = fs.readFileSync(SITEMAP_PATH, 'utf8');
    let addedCount = 0;
    let updatedCount = 0;

    for (const entry of entries) {
        const escapedUrl = entry.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const locRegex = new RegExp(`(<url>\\s*<loc>${escapedUrl}</loc>\\s*<lastmod>)[^<]+(</lastmod>)`);

        if (sitemapXml.includes(`<loc>${entry.url}</loc>`)) {
            if (locRegex.test(sitemapXml)) {
                sitemapXml = sitemapXml.replace(locRegex, `$1${entry.lastmod}$2`);
                updatedCount++;
            }
        } else {
            const newUrlBlock = `  <url>\n    <loc>${entry.url}</loc>\n    <lastmod>${entry.lastmod}</lastmod>\n    <changefreq>${entry.changefreq}</changefreq>\n    <priority>${entry.priority}</priority>\n  </url>`;
            sitemapXml = sitemapXml.replace('</urlset>', `${newUrlBlock}\n</urlset>`);
            addedCount++;
        }
    }

    fs.writeFileSync(SITEMAP_PATH, sitemapXml, 'utf8');
    console.log(`🗺️ Updated sitemap.xml (Added: ${addedCount}, Updated: ${updatedCount})`);
}

/**
 * 日本時間（Asia/Tokyo）の YYYY-MM-DD 文字列を取得する（UTC実行環境での1日ズレを防止）
 */
function getJstIsoDate(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);
    const year = parts.find(p => p.type === 'year').value;
    const month = parts.find(p => p.type === 'month').value;
    const day = parts.find(p => p.type === 'day').value;
    return `${year}-${month}-${day}`;
}

/**
 * 英語固定ページ（/en/, /en/about/, /en/privacy/）をビルドして安全に書き出す
 */
function buildEnStaticPages() {
    console.log('\nBuilding English static pages (Top / About / Privacy)...');
    const todayStr = getJstIsoDate();
    const sitemapEntries = [];

    for (const page of STATIC_EN_PAGES) {
        const contentHtml = typeof page.getMainContentHtml === 'function'
            ? page.getMainContentHtml()
            : page.mainContentHtml;

        const html = renderEnPage({
            enPath: page.enPath,
            jaEquivalentPath: page.jaEquivalentPath,
            title: page.title,
            metaDescription: page.metaDescription,
            ogType: page.ogType || 'article',
            ogImage: `${BASE_URL}/bg_tokyo_new.jpg`,
            heroBgImage: page.heroBgImage,
            mainContentHtml: contentHtml
        });

        writeEnHtmlSafely(page.outputDir, html);

        sitemapEntries.push({
            url: `${BASE_URL}${normalizeUrlPath(page.enPath)}`,
            lastmod: todayStr,
            changefreq: page.sitemapChangefreq || 'monthly',
            priority: page.sitemapPriority || '0.5'
        });
    }

    return sitemapEntries;
}

/**
 * 英語都市別ガイドページ（/en/[city]/）を data/cities_en.json & data/hotels_en.json からビルドする
 */
function buildEnCityPages() {
    if (!fs.existsSync(DATA_CITIES_EN_PATH) || !fs.existsSync(DATA_HOTELS_EN_PATH)) {
        console.log('⚠️ data/cities_en.json または data/hotels_en.json が見つからないため都市別ビルドをスキップします。');
        return [];
    }

    console.log('\nBuilding English city guide pages (/en/[city]/)...');
    const citiesConfig = JSON.parse(fs.readFileSync(DATA_CITIES_EN_PATH, 'utf8'));
    const hotelsData = JSON.parse(fs.readFileSync(DATA_HOTELS_EN_PATH, 'utf8'));
    const todayStr = getJstIsoDate();
    const sitemapEntries = [];

    for (const [key, city] of Object.entries(citiesConfig)) {
        const slug = city.slug || key;
        const enPagePath = `/en/${slug}/`;

        // 対象都市のホテルを抽出（guide_only ホテルは特集ガイド専用のため都市一覧からは除外）
        const cityHotels = Object.values(hotelsData).filter(h => !h.guide_only && (h.city || '').toLowerCase() === slug.toLowerCase());
        const hotelsGridHtml = cityHotels.length > 0
            ? cityHotels.map(hotel => renderCityHotelCard(hotel)).join('')
            : `<p style="color: #475569;">Curated hotel picks for ${city.name_en} are coming soon.</p>`;

        // 都市イントロ解説
        const introHtml = (city.intro_sections || [])
            .map(sec => `
                <div style="margin-bottom: 1.5rem;">
                    <h2 style="font-size: 1.25rem; font-weight: 700; color: #0f172a; margin-bottom: 0.65rem; text-align: left;">${sec.heading}</h2>
                    <div style="font-size: 1rem; line-height: 1.75; color: #334155; text-align: left;">${sec.body_html}</div>
                </div>`)
            .join('');

        // 関連特集ガイドリンク
        const relatedHtml = Array.isArray(city.related_guides) && city.related_guides.length > 0
            ? `<div style="margin-top: 1.5rem; padding-top: 1.25rem; border-top: 1px solid rgba(144,180,206,0.3);">
                <h3 style="font-size: 1.05rem; font-weight: 700; color: #0f172a; margin-bottom: 0.65rem;">Related Curated Guides</h3>
                <ul style="padding-left: 1.25rem; margin: 0;">
                    ${city.related_guides.map(g => `<li><a href="${g.url}" style="color: #0284c7; font-weight: 600; text-decoration: none;">${g.title} <i class="fa-solid fa-arrow-right"></i></a></li>`).join('')}
                </ul>
               </div>`
            : '';

        // 福岡ページ専用の九州周遊＆女性一人旅ガイド回遊セクション
        const fukuokaHubHtml = slug.toLowerCase() === 'fukuoka' ? `
            <section id="fukuoka-hub-links" style="padding: 1rem 0 2.5rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div class="glass-container" style="padding: 1.75rem; border-left: 5px solid #ec4899; background: linear-gradient(135deg, rgba(253, 242, 248, 0.92), rgba(255, 255, 255, 0.96)); margin-bottom: 2rem; text-align: left;">
                        <span style="display: inline-block; font-size: 0.74rem; font-weight: 800; text-transform: uppercase; letter-spacing: 0.08em; color: #db2777; background: #fce7f3; padding: 0.25rem 0.65rem; border-radius: 999px; margin-bottom: 0.65rem;">
                            <i class="fa-solid fa-shield-heart"></i> Popular Curated Guide
                        </span>
                        <h2 style="font-size: 1.35rem; font-weight: 800; color: #0f172a; margin: 0 0 0.5rem;">Female Solo Travelers Guide: Safe &amp; Clean Hotels in Fukuoka</h2>
                        <p style="font-size: 0.95rem; color: #334155; line-height: 1.65; margin: 0 0 1.15rem;">
                            Looking for keycard elevator security, ladies-only floors, and stays within a 1-minute subway walk from Fukuoka Airport? Explore our dedicated solo female traveler guide.
                        </p>
                        <a href="/en/guides/fukuoka-solo-female-travel-hotels/" style="display: inline-flex; align-items: center; gap: 0.5rem; background: #db2777; color: #ffffff; padding: 0.72rem 1.35rem; border-radius: 8px; font-weight: 700; font-size: 0.92rem; text-decoration: none; box-shadow: 0 4px 12px rgba(219, 39, 119, 0.25);">
                            <span>Read Female Solo Travelers Guide</span>
                            <i class="fa-solid fa-arrow-right"></i>
                        </a>
                    </div>

                    <div class="glass-container" style="padding: 1.75rem; text-align: left;">
                        <h2 class="section-title" style="margin: 0 0 0.45rem; text-align: left; font-size: 1.35rem;">Explore More of Kyushu from Fukuoka</h2>
                        <p style="font-size: 0.94rem; color: #475569; margin: 0 0 1.25rem; line-height: 1.6;">
                            Use Fukuoka as your gateway to all 7 prefectures of Kyushu—easily accessible via Shinkansen, JR limited express trains, or direct airport highway buses without renting a car.
                        </p>
                        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 1rem;">
                            <a href="/en/kumamoto/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Kumamoto <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">35 min via Kyushu Shinkansen</div>
                            </a>
                            <a href="/en/oita/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Oita (Beppu &amp; Yufuin) <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">~2 hrs via JR Sonic / Yufuin-go Bus</div>
                            </a>
                            <a href="/en/nagasaki/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Nagasaki <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">1.5 hrs via Shinkansen / Express Bus</div>
                            </a>
                            <a href="/en/kagoshima/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Kagoshima <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">~80 min via Kyushu Shinkansen</div>
                            </a>
                            <a href="/en/miyazaki/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Miyazaki <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">45 min Flight / Direct Phoenix Bus</div>
                            </a>
                            <a href="/en/saga/" style="display: block; padding: 1.1rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                                <div style="font-weight: 800; color: #0f172a; margin-bottom: 0.25rem;">Saga (Ureshino &amp; Karatsu) <i class="fa-solid fa-arrow-right" style="font-size: 0.78rem; color: #0284c7;"></i></div>
                                <div style="font-size: 0.84rem; color: #475569;">36 min via JR Express / Direct Subway</div>
                            </a>
                        </div>
                    </div>
                </div>
            </section>` : '';

        const mainContentHtml = `
            <section class="niche-hero" style="padding: 7rem 5% 2.5rem; text-align: center;">
                <div class="container">
                    <div class="breadcrumbs" style="max-width: 1100px; margin: 0 auto 1.5rem; text-align: left; font-size: 0.85rem;">
                        <a href="/en/">Home</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                        <span>${city.name_en} Hotels</span>
                    </div>
                    <h1 class="niche-title" style="margin-bottom: 0.75rem;">${city.hero?.h1 || `Best Hotels in ${city.name_en}`}</h1>
                    ${city.hero?.subtitle ? `<p style="color: rgba(255,255,255,0.9); max-width: 760px; margin: 0 auto 0.75rem;">${city.hero.subtitle}</p>` : ''}
                    <p style="font-size: 0.8rem; color: rgba(255,255,255,0.85); max-width: 760px; margin: 0 auto; line-height: 1.5;">
                        Affiliate Disclosure: TABI-PLAN contains affiliate links. If you book through these links, we may earn a small commission at no extra cost to you.
                    </p>
                </div>
            </section>

            ${introHtml ? `
            <section id="niche-guide" style="padding: 1.5rem 0;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div class="glass-container" style="padding: 1.75rem; text-align: left;">
                        ${introHtml}
                        ${relatedHtml}
                    </div>
                </div>
            </section>` : ''}

            <section id="hotels" class="hotels-section" style="padding: 2rem 0 3rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 1.5rem; flex-wrap: wrap; gap: 0.75rem;">
                        <h2 class="section-title" style="margin-bottom: 0; text-align: left;">Top Handpicked Hotels in ${city.name_en}</h2>
                        ${city.updated_at ? `<p style="font-size: 0.85rem; color: #64748b; margin: 0;">Last Updated: ${city.updated_at}</p>` : ''}
                    </div>
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(310px, 1fr)); gap: 1.5rem;">
                        ${hotelsGridHtml}
                    </div>
                </div>
            </section>

            ${fukuokaHubHtml}

            ${city.gyg_widget_html && city.gyg_widget_html.trim() !== '' ? `
            <section id="tours" style="padding: 1rem 0 4rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <h2 class="section-title" style="margin-bottom: 1.25rem; text-align: left;">Top Things to Do &amp; Tours in ${city.name_en}</h2>
                    <div class="glass-container" style="padding: 1.75rem;">
                        ${city.gyg_widget_html}
                    </div>
                </div>
            </section>` : `
            <!-- Top Things to Do & Tours in ${city.name_en}: GetYourGuide Widget Placeholder (set gyg_widget_html in data/cities_en.json) -->`}`;

        const html = renderEnPage({
            enPath: enPagePath,
            jaEquivalentPath: city.ja_path,
            title: city.seo?.title || `Best Hotels in ${city.name_en} | TABI-PLAN`,
            metaDescription: city.seo?.meta_description || '',
            ogImage: city.seo?.og_image || `${BASE_URL}/bg_tokyo_new.jpg`,
            heroBgImage: city.hero?.bg_image ? `url('${city.hero.bg_image}')` : "url('/bg_tokyo_new.jpg')",
            mainContentHtml
        });

        writeEnHtmlSafely(slug, html);

        sitemapEntries.push({
            url: `${BASE_URL}${normalizeUrlPath(enPagePath)}`,
            lastmod: city.updated_at || todayStr,
            changefreq: 'weekly',
            priority: '0.85'
        });
    }

    return sitemapEntries;
}

/**
 * 英語特集ガイドページ（/en/guides/[slug]/）をビルドする
 * data/hotels_en.json を優先参照し、都市ページとホテル情報・アフィリエイトリンクを統一する
 */
function buildEnGuidePages() {
    if (!fs.existsSync(EN_GUIDES_PATH)) {
        console.log('⚠️ en_guides_config.json が見つからないためスキップします。');
        return [];
    }

    console.log('\nBuilding English guide pages (/en/guides/[slug]/)...');
    const guidesConfig = JSON.parse(fs.readFileSync(EN_GUIDES_PATH, 'utf8'));
    const legacyHotelsData = fs.existsSync(EN_HOTELS_PATH)
        ? JSON.parse(fs.readFileSync(EN_HOTELS_PATH, 'utf8'))
        : {};
    const cityHotelsData = fs.existsSync(DATA_HOTELS_EN_PATH)
        ? JSON.parse(fs.readFileSync(DATA_HOTELS_EN_PATH, 'utf8'))
        : {};
    const hotelsData = { ...legacyHotelsData, ...cityHotelsData };
    const todayStr = getJstIsoDate();
    const sitemapEntries = [];

    for (const [key, guide] of Object.entries(guidesConfig)) {
        const slug = guide.slug || key;
        const enPagePath = `/en/guides/${slug}/`;

        const sectionsHtml = (guide.guideSections || [])
            .map(sec => `
                <div style="margin-bottom: 1.75rem;">
                    <h2 style="font-size: 1.3rem; font-weight: 700; color: #0f172a; margin-bottom: 0.75rem; text-align: left;">${sec.heading}</h2>
                    <div style="font-size: 1rem; line-height: 1.75; color: #334155; text-align: left;">${sec.bodyHtml}</div>
                </div>`)
            .join('');

        const guideColumnWrapper = sectionsHtml ? `
            <section id="niche-guide" style="padding: 1.5rem 0;">
                <div class="container" style="max-width: 1000px; padding: 0 15px;">
                    <div class="glass-container" style="padding: 1.75rem; text-align: left;">
                        ${sectionsHtml}
                    </div>
                </div>
            </section>` : '';

        const targetHotels = (guide.hotelIds || [])
            .map(id => hotelsData[id])
            .filter(Boolean);

        const hotelsGridHtml = targetHotels.length > 0
            ? targetHotels.map(hotel => (hotel.name_en ? renderCityHotelCard(hotel) : renderHotelCard(hotel))).join('')
            : `<p style="color: #475569;">Curated hotel recommendations for this area are being updated.</p>`;

        const citySlugLower = (guide.city || '').toLowerCase();
        const soloGuides = Object.values(guidesConfig).filter(g => (g.slug || '').includes('solo-female-travel-hotels') && g.slug !== slug);
        const soloGuideCardsHtml = soloGuides.map(g => `
            <a href="/en/guides/${g.slug}/" style="display: block; padding: 1rem 1.15rem; border-radius: 10px; background: #f8fafc; border: 1px solid rgba(148, 163, 184, 0.3); text-decoration: none; color: inherit;">
                <div style="font-size: 0.72rem; font-weight: 800; color: #db2777; text-transform: uppercase; letter-spacing: 0.06em; margin-bottom: 0.25rem;">${g.city} Solo Female Guide</div>
                <div style="font-weight: 700; color: #0f172a; font-size: 0.94rem; line-height: 1.4;">${g.hero?.h1 || g.slug} <i class="fa-solid fa-arrow-right" style="font-size: 0.75rem; color: #0284c7;"></i></div>
            </a>`).join('');

        const relatedNavigationHtml = `
            <section id="guide-cross-links" style="padding: 0 0 4rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div class="glass-container" style="padding: 1.75rem; text-align: left;">
                        ${citySlugLower ? `
                        <div style="margin-bottom: 1.5rem; padding-bottom: 1.25rem; border-bottom: 1px solid rgba(148, 163, 184, 0.25);">
                            <h2 style="font-size: 1.2rem; font-weight: 800; color: #0f172a; margin: 0 0 0.5rem;">Explore All ${guide.city} Hotels &amp; Area Guide</h2>
                            <p style="font-size: 0.92rem; color: #475569; margin: 0 0 0.9rem;">Compare more ${guide.city} neighborhoods, airport transit tips, and curated tours on our main ${guide.city} city page.</p>
                            <a href="/en/${citySlugLower}/" style="display: inline-flex; align-items: center; gap: 0.5rem; background: #0284c7; color: #ffffff; padding: 0.65rem 1.25rem; border-radius: 8px; font-weight: 700; font-size: 0.9rem; text-decoration: none;">
                                <span>Explore ${guide.city} City Guide</span>
                                <i class="fa-solid fa-arrow-right"></i>
                            </a>
                        </div>` : ''}
                        ${soloGuideCardsHtml ? `
                        <div>
                            <h3 style="font-size: 1.1rem; font-weight: 800; color: #0f172a; margin: 0 0 0.45rem;">${slug !== 'fukuoka-solo-female-travel-hotels' ? 'Also Planning a Trip to Fukuoka or Other Cities?' : 'Explore Female Solo Traveler Guides in Other Cities'}</h3>
                            <p style="font-size: 0.9rem; color: #475569; margin: 0 0 1rem;">Browse our safety-first hotel guides for solo female travelers across Japan.</p>
                            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 0.9rem;">
                                ${soloGuideCardsHtml}
                            </div>
                        </div>` : ''}
                    </div>
                </div>
            </section>`;

        const mainContentHtml = `
            <section class="niche-hero" style="padding: 7rem 5% 2.5rem; text-align: center;">
                <div class="container">
                    <div class="breadcrumbs" style="max-width: 1000px; margin: 0 auto 1.5rem; text-align: left; font-size: 0.85rem;">
                        <a href="/en/">Home</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                        <a href="/en/guides/">Guides</a> <i class="fa-solid fa-chevron-right" style="font-size: 0.6rem; margin: 0 0.5rem;"></i>
                        <span>${guide.hero?.h1 || slug}</span>
                    </div>
                    <h1 class="niche-title" style="margin-bottom: 0.75rem;">${guide.hero?.h1 || slug}</h1>
                    ${guide.hero?.subtitle ? `<p style="color: rgba(255,255,255,0.9); max-width: 760px; margin: 0 auto 0.75rem;">${guide.hero.subtitle}</p>` : ''}
                    <p style="font-size: 0.8rem; color: rgba(255,255,255,0.85); max-width: 760px; margin: 0 auto; line-height: 1.5;">
                        Affiliate Disclosure: TABI-PLAN contains affiliate links. If you book through these links, we may earn a small commission at no extra cost to you.
                    </p>
                </div>
            </section>

            ${guideColumnWrapper}

            <section id="hotels" class="hotels-section" style="padding: 2rem 0 2.5rem;">
                <div class="container" style="max-width: 1100px; padding: 0 15px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-end; margin-bottom: 1.5rem; flex-wrap: wrap; gap: 0.75rem;">
                        <h2 class="section-title" style="margin-bottom: 0; text-align: left;">Recommended Hotels</h2>
                        ${guide.updatedAt ? `<p style="font-size: 0.85rem; color: #64748b; margin: 0;">Last Updated: ${guide.updatedAt}</p>` : ''}
                    </div>
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 1.5rem;">
                        ${hotelsGridHtml}
                    </div>
                </div>
            </section>

            ${relatedNavigationHtml}`;

        const finalHtml = renderEnPage({
            enPath: enPagePath,
            jaEquivalentPath: guide.jaEquivalentPath,
            title: guide.seo?.title || `${guide.hero?.h1 || slug} | Tabi Plan`,
            metaDescription: guide.seo?.metaDescription || '',
            ogImage: guide.seo?.ogImage || `${BASE_URL}/bg_tokyo_new.jpg`,
            heroBgImage: guide.hero?.bgImage ? `url('${guide.hero.bgImage}')` : "url('/bg_tokyo_new.jpg')",
            mainContentHtml
        });

        writeEnHtmlSafely(`guides/${slug}`, finalHtml);

        sitemapEntries.push({
            url: `${BASE_URL}${normalizeUrlPath(enPagePath)}`,
            lastmod: guide.updatedAt || todayStr,
            changefreq: 'weekly',
            priority: '0.8'
        });
    }

    return sitemapEntries;
}

/**
 * 英語ディレクトリ（/en/）全体のビルドを実行する統括関数
 */
function runEnBuild() {
    console.log('========================================');
    console.log('Starting English (/en/) Static Build...');
    console.log('========================================');

    const staticEntries = buildEnStaticPages();
    const cityEntries = buildEnCityPages();
    const guideEntries = buildEnGuidePages();
    updateSitemapForEnPages([...staticEntries, ...cityEntries, ...guideEntries]);

    console.log('========================================');
    console.log('English (/en/) Build Completed!');
    console.log('========================================');
}

if (require.main === module) {
    runEnBuild();
}

module.exports = {
    normalizeUrlPath,
    loadEnPartials,
    buildEnSeoMetaTags,
    writeEnHtmlSafely,
    renderEnPage,
    renderOtaButtons,
    renderHotelCard,
    renderCityHotelCard,
    buildEnGuidesGridHtml,
    buildEnDestinationsGridHtml,
    updateSitemapForEnPages,
    buildEnStaticPages,
    buildEnCityPages,
    buildEnGuidePages,
    runEnBuild
};
