const fs = require('fs');
const path = require('path');
const { GoogleAuth } = require('google-auth-library');
const { sheets_v4 } = require('@googleapis/sheets');

async function getSheetsClient(credentialsPath) {
    const abs = path.resolve(credentialsPath);
    if (!fs.existsSync(abs)) {
        throw new Error(`❌ credentials.json not found at ${abs}`);
    }

    const raw = fs.readFileSync(abs, 'utf8');
    const json = JSON.parse(raw);
    const saEmail = json.client_email;

    const auth = new GoogleAuth({
        keyFile: abs,
        scopes: ['https://www.googleapis.com/auth/spreadsheets']
    });

    const authClient = await auth.getClient();
    const client = new sheets_v4.Sheets({ auth: authClient });

    if (process.env.DEBUG_SHEETS_AUTH === '1' && saEmail) {
        console.log(`[debug] Using Service Account: ${saEmail}`);
    }

    return client;
}

async function ensureSheetTab(client, spreadsheetId, sheetName) {
    const meta = await client.spreadsheets.get({
        spreadsheetId,
        fields: 'sheets(properties(sheetId,title))',
    });
    const found = (meta.data.sheets || []).find((s) => s.properties && s.properties.title === sheetName);
    if (found) return found.properties.sheetId;

    const res = await client.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
            requests: [{ addSheet: { properties: { title: sheetName } } }],
        },
    });
    return res.data.replies[0].addSheet.properties.sheetId;
}


async function copyColumnWidthsFromTemplate(client, spreadsheetId, sourceSheetName, targetSheetId, columnCount) {
    if (!sourceSheetName) return;

    const meta = await client.spreadsheets.get({
        spreadsheetId,
        fields: 'sheets(properties(sheetId,title),data(columnMetadata(pixelSize)))',
    });

    const sheets = meta.data.sheets || [];

    const source = sheets.find(s => s.properties && s.properties.title === sourceSheetName);
    if (!source || !source.data || !source.data.length) {
        console.warn(`⚠️ Template sheet "${sourceSheetName}" not found or has no column metadata.`);
        return;
    }

    const columnMetadata = source.data[0].columnMetadata || [];
    if (!columnMetadata.length) {
        console.warn(`⚠️ Template sheet "${sourceSheetName}" has no columnMetadata; cannot copy widths.`);
        return;
    }

    const requests = [];

    for (let i = 0; i < columnCount && i < columnMetadata.length; i++) {
        const metaCol = columnMetadata[i];
        if (!metaCol || typeof metaCol.pixelSize !== 'number') continue;

        requests.push({
            updateDimensionProperties: {
                range: {
                    sheetId: targetSheetId,
                    dimension: 'COLUMNS',
                    startIndex: i,
                    endIndex: i + 1,
                },
                properties: {
                    pixelSize: metaCol.pixelSize,
                },
                fields: 'pixelSize',
            },
        });
    }

    if (requests.length) {
        await client.spreadsheets.batchUpdate({
            spreadsheetId,
            requestBody: { requests },
        });
        // console.log(`📏 Copied column widths from "${sourceSheetName}" to sheetId ${targetSheetId}`);
    }
}





async function updateSheetWithRows({ spreadsheetId, sheetName, credentialsPath, rows }) {
    const client = await getSheetsClient(credentialsPath);
    const sheetId = await ensureSheetTab(client, spreadsheetId, sheetName);

    const rowCount = rows.length;
    const colCount = rows.length ? rows[0].length : 0;




    // 1) BACK UP EXISTING COLUMN C → COLUMN E (CONTENT BANK)
    try {
        const existingC = await client.spreadsheets.values.get({
            spreadsheetId,
            range: `${sheetName}!C1:C${rowCount}`,
            majorDimension: 'ROWS',
        });

        const existingValues = existingC.data.values || [];

        if (existingValues.length) {
            await client.spreadsheets.values.update({
                spreadsheetId,
                range: `${sheetName}!E1:E${existingValues.length}`,
                valueInputOption: 'RAW',
                requestBody: { values: existingValues },
            });
            // Optional: console.log(`📦 Backed up ${existingValues.length} rows from C to E`);
        }
    } catch (err) {
        console.warn('⚠️ Could not back up column C to E:', err.message || err);
    }

    // 2) WRITE NEW DATA INTO A–D
    // We keep column D empty; conditional formatting handles the visual pass/fail.
    const paddedRows = rows.map(row => [...row.slice(0, 3), '']);

    await client.spreadsheets.values.update({
        spreadsheetId,
        range: `${sheetName}!A1:D${rowCount}`,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values: paddedRows }
    });

    // 3a) MATCH COLUMN WIDTHS FROM TEMPLATE SHEET
    const templateSheetName = process.env.TEMPLATE_SHEET_NAME || process.env.SHEET_NAME || 'LandingPage';
    // Only bother copying if this isn't the template itself
    if (templateSheetName && templateSheetName !== sheetName) {
        await copyColumnWidthsFromTemplate(client, spreadsheetId, templateSheetName, sheetId, colCount || 4);
    }



    // 3b) CONDITIONAL FORMATTING FOR COLUMN D (UNCHANGED)
    const green = { red: 0.85, green: 0.97, blue: 0.85 };
    const red = { red: 0.98, green: 0.85, blue: 0.85 };

    const requests = [
        {
            repeatCell: {
                range: {
                    sheetId,
                    startRowIndex: 0,
                    // Columns A–E → indexes 0..5 (endIndex is exclusive)
                    startColumnIndex: 0,
                    endColumnIndex: 5
                },
                cell: {
                    userEnteredFormat: {
                        wrapStrategy: 'CLIP'
                    }
                },
                fields: 'userEnteredFormat.wrapStrategy'
            }
        },



        {
            addConditionalFormatRule: {
                rule: {
                    ranges: [{
                        sheetId,
                        startRowIndex: 0,
                        startColumnIndex: 3, // Column D
                        endColumnIndex: 4
                    }],
                    booleanRule: {
                        condition: {
                            type: 'CUSTOM_FORMULA',
                            values: [{ userEnteredValue: '=B1=C1' }]
                        },
                        format: { backgroundColor: green }
                    }
                },
                index: 0
            }
        },
        {
            addConditionalFormatRule: {
                rule: {
                    ranges: [{
                        sheetId,
                        startRowIndex: 0,
                        startColumnIndex: 3, // Column D
                        endColumnIndex: 4
                    }],
                    booleanRule: {
                        condition: {
                            type: 'CUSTOM_FORMULA',
                            values: [{ userEnteredValue: '=B1<>C1' }]
                        },
                        format: { backgroundColor: red }
                    }
                },
                index: 1
            }
        }
    ];

    await client.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
}


module.exports = { updateSheetWithRows, getSheetsClient };
