const playwright = require('playwright');

async function scrapePage(url) {
    const browser = await playwright.chromium.launch();
    const page = await browser.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 60000 });

    const { items, links } = await page.evaluate(() => {
        const isVisible = (el) => {
            const style = window.getComputedStyle(el);
            return (
                style &&
                style.visibility !== 'hidden' &&
                style.display !== 'none' &&
                el.offsetParent !== null
            );
        };

        // PRIORITIZE IDs, then readable classes, then XPath
        const buildSelector = (el) => {
            // 1) If element itself has an id
            if (el.id) return `#${el.id}`;

            const getReadableClass = (element) => {
                const classes = Array.from(element.classList || []).filter(cls =>
                    /^[a-zA-Z0-9_-]+$/.test(cls)
                );
                return classes.length ? classes[0] : null;
            };

            // 2) Closest ancestor with id
            let node = el.parentElement;
            while (node && node !== document.body) {
                if (node.id) {
                    const readableClass = getReadableClass(el);
                    let part = el.tagName.toLowerCase();
                    if (readableClass) {
                        part += `.${readableClass}`;
                    }
                    return `#${node.id} ${part}`;
                }
                node = node.parentElement;
            }

            // 3) Own readable class
            const ownClass = getReadableClass(el);
            if (ownClass) {
                return `${el.tagName.toLowerCase()}.${ownClass}`;
            }

            // 4) XPath fallback
            const getXPath = (node) => {
                if (!node) return '';
                if (node.id) return `//*[@id="${node.id}"]`;
                const parts = [];
                while (node && node.nodeType === 1) {
                    let index = 1;
                    let sibling = node.previousElementSibling;
                    while (sibling) {
                        if (sibling.tagName === node.tagName) index++;
                        sibling = sibling.previousElementSibling;
                    }
                    const tag = node.tagName.toLowerCase();
                    parts.unshift(`${tag}[${index}]`);
                    node = node.parentElement;
                }
                return '/' + parts.join('/');
            };

            return getXPath(el);
        };

        const items = [];
        const all = Array.from(document.querySelectorAll('body *'));

        for (let i = 0; i < all.length; i++) {
            const el = all[i];
            const text = el.innerText?.trim();
            if (!text || text.length < 2 || !isVisible(el)) continue;

            const selector = buildSelector(el);
            items.push([selector, text]);
        }

        // Collect internal links: href="/something"
        const linkSet = new Set();
        const anchorEls = Array.from(document.querySelectorAll('a[href]'));

        anchorEls.forEach(a => {
            const href = a.getAttribute('href');
            if (!href) return;
            // Only same-site, path-based links for now
            if (href.startsWith('/') && !href.startsWith('//') && !href.startsWith('/#')) {
                const clean = href.split('#')[0].trim();
                if (clean) linkSet.add(clean);
            }
        });

        return {
            items,
            links: Array.from(linkSet)
        };
    });

    await browser.close();

    const headers = items.map(d => d[0]);
    const values = items.map(d => d[1]);

    // Now also returning links
    return { headers, values, links };
}

module.exports = scrapePage;
