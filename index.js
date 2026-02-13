require('dotenv').config();
const path = require('path');
const scrapePage = require('./scrapePage');
const { updateSheetWithRows } = require('./updateSheet');

const SHEET_ID = process.env.SHEET_ID;
const LANDING_SHEET_NAME = process.env.SHEET_NAME || 'LandingPage';
const TARGET_URL = process.env.TARGET_URL || 'https://www.nfl.com/';
const CREDENTIALS_PATH = path.resolve(__dirname, 'credentials.json');
const MAX_LINKED_PAGES = Number(process.env.MAX_LINKED_PAGES || 15); // safety cap

function makeSheetNameFromHref(href) {
    try {
        // Normalize path from href
        const url = new URL(href, TARGET_URL);
        let pathPart = url.pathname;             // e.g. "/plus/" → "/plus/"
        pathPart = pathPart.replace(/\/+/g, ' ').trim(); // "plus"
        if (!pathPart) return 'landing page';

        // Turn path into a readable sheet name: "plus", "scores_week_1", etc.
        let name = pathPart
            .replace(/[^\w]+/g, ' ')    // non-word → space
            .trim()
            .replace(/\s+/g, '_');      // spaces → underscore

        if (!name) name = 'page';
        // Sheets tab name limit is 100 chars; let’s be safe:
        return name.slice(0, 80);
    } catch {
        return 'page';
    }
}

async function writePageToSheet(url, sheetName) {
    console.log(`🔍 Scraping ${url} → sheet "${sheetName}"`);

    const { headers, values } = await scrapePage(url);

    const tableRows = headers.map((selector, i) => [
        selector,
        values[i] || '',
        '' // Column C placeholder; Column D is colored by formatting
    ]);

    await updateSheetWithRows({
        spreadsheetId: SHEET_ID,
        sheetName,
        credentialsPath: CREDENTIALS_PATH,
        rows: tableRows
    });

    console.log(`✅ Sheet "${sheetName}" updated with ${headers.length} elements.`);
}

async function runFrontendReader() {
    // 1) Landing page
    console.log(`🏠 Landing page: ${TARGET_URL}`);
    const { headers, values, links } = await scrapePage(TARGET_URL);

    const landingRows = headers.map((selector, i) => [
        selector,
        values[i] || '',
        ''
    ]);

    await updateSheetWithRows({
        spreadsheetId: SHEET_ID,
        sheetName: LANDING_SHEET_NAME,
        credentialsPath: CREDENTIALS_PATH,
        rows: landingRows
    });

    console.log(`✅ Landing page sheet "${LANDING_SHEET_NAME}" updated with ${headers.length} elements.`);

    // 2) Linked pages (one hop from landing)
    const base = new URL(TARGET_URL);
    const uniqueLinks = Array.from(new Set(links));
    const limitedLinks = uniqueLinks.slice(0, MAX_LINKED_PAGES); // safety cap

    for (const href of limitedLinks) {
        const pageUrl = new URL(href, base).toString();
        const sheetName = makeSheetNameFromHref(href);

        await writePageToSheet(pageUrl, sheetName);
    }

    console.log('🌍 Finished updating landing + linked pages.');
}

runFrontendReader().catch(err => {
    console.error('❌ Error in Front-End Reader:', err.message || err);
});
