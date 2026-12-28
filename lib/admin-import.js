/**
 * Shared Bulk Excel / CSV / JSON Import & Offline Member Activation Engine
 * Powers /api/admin/import/*, /api/admin/offline/provision-all, and /api/admin/credentials
 */
const ExcelJS = require('exceljs');
const xlsx = require('xlsx');

const PREVIEW_TTL_MS = 60 * 60 * 1000; // 1 hour
const MAX_PREVIEW_ROWS = 5000;
const previewCache = new Map();
const jobsCache = new Map();

function pruneCaches() {
    const now = Date.now();
    for (const [k, v] of previewCache.entries()) {
        if (now - v.createdAt > PREVIEW_TTL_MS) previewCache.delete(k);
    }
    for (const [k, v] of jobsCache.entries()) {
        if (now - v.createdAt > PREVIEW_TTL_MS * 4) jobsCache.delete(k);
    }
}

function normalizeHeader(h) {
    return String(h || '')
        .replace(/^\uFEFF/, '')
        .replace(/\([^)]*\)/g, ' ')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '');
}

const HEADER_ALIASES = new Map([
    // Member ID
    ['memberid', 'member_id'], ['profileid', 'member_id'], ['id', 'member_id'], ['vmid', 'member_id'],
    // Full Name
    ['fullname', 'full_name'], ['name', 'full_name'], ['candidatename', 'full_name'], ['firstname', 'full_name'],
    ['பெயர்', 'full_name'], ['full_name', 'full_name'],
    // Gender
    ['gender', 'gender'], ['sex', 'gender'], ['பாலினம்', 'gender'],
    // Mobile
    ['mobilenumber', 'mobile_number'], ['mobile', 'mobile_number'], ['phone', 'mobile_number'],
    ['phonenumbers', 'mobile_number'], ['phonenumber', 'mobile_number'], ['contactnumber', 'mobile_number'],
    ['contactno', 'mobile_number'], ['whatsapp', 'whatsapp'], ['whatsappnumbers', 'whatsapp'], ['whatsappnumber', 'whatsapp'],
    // Email
    ['email', 'email_address'], ['emailaddress', 'email_address'], ['mail', 'email_address'],
    // DOB & Age
    ['dob', 'dob'], ['dateofbirth', 'dob'], ['birthdate', 'dob'], ['பிறந்ததேதி', 'dob'], ['age', 'age'],
    // Birth time & place
    ['birthtime', 'birth_time'], ['timeofbirth', 'birth_time'], ['பிறந்தநேரம்', 'birth_time'],
    ['birthplace', 'birth_place'], ['placeofbirth', 'birth_place'], ['பிறந்தஇடம்', 'birth_place'],
    // Height
    ['height', 'height'], ['உயரம்', 'height'],
    // Marital Status
    ['maritalstatus', 'marital_status'], ['marriagestatus', 'marital_status'], ['status', 'marital_status'],
    // Location / District / Series
    ['district', 'district'], ['city', 'city'], ['town', 'city'], ['location', 'city'],
    ['address', 'address'], ['contactaddress', 'address'], ['contactaddresslocation', 'address'], ['locality', 'address'],
    ['state', 'state'], ['country', 'country'],
    // Education & Career
    ['education', 'education'], ['qualification', 'education'], ['கல்வித்தகுதி', 'education'],
    ['job', 'job'], ['occupation', 'job'], ['jobrole', 'job'], ['jobroles', 'job'], ['work', 'job'], ['வேலை', 'job'],
    ['monthlyincome', 'monthly_income'], ['annualincome', 'monthly_income'], ['income', 'monthly_income'], ['salary', 'monthly_income'],
    // Family
    ['father', 'father'], ['fathername', 'father'], ['fathernameoccupation', 'father'],
    ['mother', 'mother'], ['mothername', 'mother'], ['mothernameoccupation', 'mother'],
    ['siblings', 'siblings'], ['property', 'property'], ['expectations', 'expectations'], ['others', 'others'],
    // Religion / Astrology
    ['religion', 'religion'],
    ['caste', 'caste'], ['community', 'caste'], ['சமூகப்பிரிவு', 'caste'],
    ['subcaste', 'subcaste'], ['subcommunity', 'subcaste'],
    ['gotra', 'gotra'], ['gothram', 'gotra'], ['கோத்ரம்', 'gotra'],
    ['rasi', 'rasi'], ['raasi', 'rasi'], ['இராசி', 'rasi'],
    ['star', 'star'], ['nakshatra', 'star'], ['நட்சத்திரம்', 'star'],
    // Media & Plan
    ['profilepictureurl', 'profile_picture_url'], ['photourl', 'profile_picture_url'], ['photo', 'profile_picture_url'],
    ['jathagamurl', 'jathagam_url'], ['horoscopeurl', 'jathagam_url'], ['horoscope', 'jathagam_url'], ['jathagam', 'jathagam_url'],
    ['plan', 'plan_name'], ['planname', 'plan_name']
]);

function mapHeaderField(rawHeader) {
    const clean = String(rawHeader || '').replace(/^\uFEFF/, '').trim();
    if (!clean) return null;
    const normFull = clean.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '');
    if (HEADER_ALIASES.has(normFull)) return HEADER_ALIASES.get(normFull);
    const normNoParen = normalizeHeader(clean);
    if (HEADER_ALIASES.has(normNoParen)) return HEADER_ALIASES.get(normNoParen);
    const parenMatch = clean.match(/\(([^)]+)\)/);
    if (parenMatch) {
        const inner = parenMatch[1].toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '');
        if (HEADER_ALIASES.has(inner)) return HEADER_ALIASES.get(inner);
    }
    return null;
}

function cleanPhone(num) {
    if (!num) return '';
    let p = String(num).replace(/\D/g, '');
    if (p.startsWith('91') && p.length === 12) p = p.slice(2);
    if (p.startsWith('0') && p.length === 11) p = p.slice(1);
    return p;
}

function normalizeGender(val) {
    const s = String(val || '').trim().toLowerCase();
    if (!s) return '';
    if (s.startsWith('f') || s.includes('female') || s.includes('bride') || s.includes('பெண்') || s.includes('woman')) return 'female';
    if (s.startsWith('m') || s.includes('male') || s.includes('groom') || s.includes('ஆண்') || s.includes('man')) return 'male';
    return '';
}

function parseFlexDate(val) {
    if (val === null || val === undefined || val === '') return null;
    if (val instanceof Date && !isNaN(val.getTime())) {
        return val.toISOString().split('T')[0];
    }
    if (typeof val === 'number' && val > 10000 && val < 90000) {
        const d = new Date(Math.round((val - 25569) * 86400 * 1000));
        if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
    }
    const str = String(val).trim();
    if (!str) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    if (!isNaN(Number(str)) && Number(str) > 10000 && Number(str) < 90000) {
        const d = new Date(Math.round((Math.floor(Number(str)) - 25569) * 86400 * 1000));
        if (!isNaN(d.getTime())) return d.toISOString().split('T')[0];
    }
    const dmy = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);
    if (dmy) {
        return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    }
    const parsed = new Date(str);
    if (!isNaN(parsed.getTime())) return parsed.toISOString().split('T')[0];
    return null;
}

function parseFlexTime(val) {
    if (!val) return null;
    const str = String(val).trim();
    const m = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
    return null;
}

function parseUploadBuffer(file) {
    if (!file || !file.buffer) {
        throw new Error('No file uploaded');
    }
    const name = String(file.originalname || 'import.xlsx');
    const ext = name.toLowerCase().split('.').pop();

    let rawRows = [];
    if (ext === 'json') {
        const text = file.buffer.toString('utf8').replace(/^\uFEFF/, '').trim();
        const parsed = text ? JSON.parse(text) : [];
        rawRows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.rows) ? parsed.rows : (Array.isArray(parsed.members) ? parsed.members : []));
    } else if (ext === 'csv') {
        const csvText = file.buffer.toString('utf8').replace(/^\uFEFF/, '');
        const wb = xlsx.read(csvText, { type: 'string', raw: true });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) throw new Error('The uploaded CSV contains no data.');
        const ws = wb.Sheets[sheetName];
        rawRows = xlsx.utils.sheet_to_json(ws, { defval: '' });
    } else if (['xlsx', 'xls'].includes(ext)) {
        const wb = xlsx.read(file.buffer, { type: 'buffer', cellDates: false });
        const sheetName = wb.SheetNames[0];
        if (!sheetName) throw new Error('The uploaded spreadsheet contains no sheets.');
        const ws = wb.Sheets[sheetName];
        rawRows = xlsx.utils.sheet_to_json(ws, { defval: '' });
    } else {
        throw new Error(`Unsupported file format (.${ext}). Please upload .xlsx, .xls, .csv, or .json.`);
    }

    if (!rawRows.length) {
        throw new Error('The uploaded file is empty (no data rows found).');
    }

    const total = rawRows.length;
    if (total > MAX_PREVIEW_ROWS) {
        rawRows = rawRows.slice(0, MAX_PREVIEW_ROWS);
    }

    const headerKeys = new Set();
    rawRows.slice(0, 20).forEach(r => Object.keys(r || {}).forEach(k => headerKeys.add(k)));

    const keyToField = {};
    const unknownColumns = [];
    for (const k of headerKeys) {
        if (k.startsWith('__EMPTY')) continue;
        const mapped = mapHeaderField(k);
        if (mapped) keyToField[k] = mapped;
        else unknownColumns.push(k);
    }

    const normalizedRows = rawRows.map((raw, idx) => {
        const obj = {};
        for (const [k, field] of Object.entries(keyToField)) {
            const val = raw[k];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
                if (!obj[field]) obj[field] = String(val).trim();
            }
        }
        return { rowNum: idx + 2, raw: obj };
    });

    return { fileName: name, total, unknownColumns, normalizedRows };
}

function resolveRowSeries(districtOrCity, seriesCfg, siteMeta, customSeries = null, fixedSeriesKey = '') {
    const idPrefix = siteMeta?.memberIdPrefix || 'RM';
    if (customSeries && customSeries.enabled && customSeries.prefix) {
        const cp = String(customSeries.prefix).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4);
        if (cp) {
            return {
                key: `custom:${cp}`,
                prefix: cp,
                label: customSeries.description || `Custom (${cp})`,
                random: true
            };
        }
    }

    const allSeries = Array.isArray(seriesCfg?.series) ? seriesCfg.series : [];
    if (fixedSeriesKey) {
        if (fixedSeriesKey === 'online' && seriesCfg?.online) {
            return { key: 'online', prefix: `${idPrefix}${seriesCfg.online.prefix || '10–19'}`, label: seriesCfg.online.city || 'Online registration', random: !!seriesCfg.online.random };
        }
        if (fixedSeriesKey === 'unassigned' && seriesCfg?.unassigned) {
            return { key: 'unassigned', prefix: `${idPrefix}${seriesCfg.unassigned.prefix || '90–99'}`, label: seriesCfg.unassigned.city || 'Unassigned district', random: !!seriesCfg.unassigned.random };
        }
        const matchedFixed = allSeries.find(s => s && (s.key === fixedSeriesKey || s.id === fixedSeriesKey || s.prefix === fixedSeriesKey));
        if (matchedFixed) {
            return { key: matchedFixed.key || matchedFixed.id, prefix: `${idPrefix}${matchedFixed.prefix}`, label: matchedFixed.city || 'Custom series', random: !!matchedFixed.random };
        }
    }

    const target = String(districtOrCity || '').trim().toLowerCase();
    if (target) {
        const matched = allSeries.find(s => {
            if (!s || s.active === false) return false;
            const c = String(s.city || '').trim().toLowerCase();
            return c && (target === c || target.includes(c) || c.includes(target));
        });
        if (matched) {
            return {
                key: matched.key || matched.id,
                prefix: `${idPrefix}${matched.prefix}`,
                label: matched.city,
                random: !!matched.random
            };
        }
    }

    const un = seriesCfg?.unassigned;
    return {
        key: 'unassigned',
        prefix: `${idPrefix}${un?.prefix || '90–99'}`,
        label: un?.city || 'Unassigned district',
        random: !!un?.random
    };
}

function createPreviewSession({
    fileName,
    targetSite,
    siteMeta,
    parsedRows,
    unknownColumns,
    existingMobiles,
    existingMemberIds,
    seriesCfg,
    customSeries,
    fixedSeriesKey,
    totalCount
}) {
    pruneCaches();
    const token = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const seenMobiles = new Set();
    const seenMemberIds = new Set();
    const bySeries = {};
    const rows = [];
    let ready = 0, skipped = 0, withWarnings = 0;

    for (const { rowNum, raw } of parsedRows) {
        const reasons = [];
        const warnings = [];

        const fullName = String(raw.full_name || '').trim();
        const mobile = cleanPhone(raw.mobile_number || raw.whatsapp || '');
        const gender = normalizeGender(raw.gender);
        const explicitId = String(raw.member_id || '').trim().toUpperCase();
        const district = String(raw.district || raw.city || '').trim();

        if (!fullName) reasons.push('Missing Full Name');
        if (!mobile || mobile.length < 10) reasons.push('Valid 10-digit Mobile Number required');
        else if (existingMobiles.has(mobile)) reasons.push(`Mobile ${mobile} already registered`);
        else if (seenMobiles.has(mobile)) reasons.push(`Duplicate mobile ${mobile} in this file`);

        if (!gender) reasons.push('Missing or unrecognized Gender (Male / Female)');

        if (explicitId) {
            if (existingMemberIds.has(explicitId)) reasons.push(`Member ID ${explicitId} already exists`);
            else if (seenMemberIds.has(explicitId)) reasons.push(`Duplicate Member ID ${explicitId} in this file`);
        }

        const msRaw = String(raw.marital_status || '').trim();
        if (targetSite === 'remarriage') {
            if (msRaw && /never/i.test(msRaw)) {
                reasons.push('Vevaha Marumanam does not accept Never Married profiles');
            } else if (!msRaw) {
                warnings.push('Marital status empty — will default to Divorced');
            }
        }

        if (targetSite === 'vishvakarma' && raw.caste && !/vishw|visw|kammalar|viswa/i.test(raw.caste)) {
            warnings.push(`Caste "${raw.caste}" will be mapped under Vishwakarma community`);
        }

        if (raw.dob && !parseFlexDate(raw.dob)) {
            warnings.push(`Could not parse DOB "${raw.dob}" — will be left blank`);
        }

        const ok = reasons.length === 0;
        const seriesInfo = explicitId
            ? { key: 'explicit', prefix: explicitId, label: 'From file' }
            : resolveRowSeries(district, seriesCfg, siteMeta, customSeries, fixedSeriesKey);

        if (ok) {
            seenMobiles.add(mobile);
            if (explicitId) seenMemberIds.add(explicitId);
            ready++;
            if (warnings.length) withWarnings++;
            const pillKey = `${seriesInfo.prefix} (${seriesInfo.label})`;
            bySeries[pillKey] = (bySeries[pillKey] || 0) + 1;
        } else {
            skipped++;
        }

        rows.push({
            row: rowNum,
            ok,
            name: fullName,
            mobile,
            gender,
            series: seriesInfo,
            reasons,
            warnings,
            data: {
                ...raw,
                member_id: explicitId || '',
                full_name: fullName,
                mobile_number: mobile,
                gender: gender || 'male',
                date_of_birth: parseFlexDate(raw.dob),
                time_of_birth: parseFlexTime(raw.birth_time)
            }
        });
    }

    const sessionPayload = {
        token,
        createdAt: Date.now(),
        mode: 'excel',
        file: fileName,
        target_site: targetSite,
        total: totalCount || rows.length,
        ready,
        skipped,
        with_warnings: withWarnings,
        by_series: bySeries,
        unknown_columns: unknownColumns || [],
        rows
    };

    previewCache.set(token, sessionPayload);
    return sessionPayload;
}

function createOfflinePreviewSession({ offlineRecords, targetSite, existingMobiles }) {
    pruneCaches();
    const token = `imp_off_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const seenMobiles = new Set();
    const bySeries = {};
    const rows = [];
    let ready = 0, skipped = 0, withWarnings = 0;

    offlineRecords.forEach((rec, i) => {
        const reasons = [];
        const warnings = [];
        const mobile = cleanPhone(rec.phone || rec.whatsapp || '');
        const fullName = String(rec.full_name || 'Member').trim();
        const gender = normalizeGender(rec.gender) || 'male';

        if (!mobile || mobile.length < 10) reasons.push('Valid 10-digit mobile number required');
        else if (existingMobiles.has(mobile)) reasons.push(`Mobile ${mobile} already has a live login`);
        else if (seenMobiles.has(mobile)) reasons.push(`Duplicate mobile ${mobile} in offline list`);

        if (!rec.member_id) warnings.push('No existing Member ID — a new one will be generated');

        const ok = reasons.length === 0;
        const mId = rec.member_id || 'AUTO';
        const seriesInfo = { key: 'offline', prefix: mId, label: rec.city || 'Keep existing ID' };

        if (ok) {
            seenMobiles.add(mobile);
            ready++;
            if (warnings.length) withWarnings++;
            const bucket = rec.city || 'Existing ID';
            bySeries[bucket] = (bySeries[bucket] || 0) + 1;
        } else {
            skipped++;
        }

        rows.push({
            row: i + 1,
            ok,
            name: fullName,
            mobile,
            gender,
            series: seriesInfo,
            reasons,
            warnings,
            offlineRecord: rec
        });
    });

    const sessionPayload = {
        token,
        createdAt: Date.now(),
        mode: 'offline',
        file: 'Offline members',
        target_site: targetSite,
        total: rows.length,
        ready,
        skipped,
        with_warnings: withWarnings,
        by_series: bySeries,
        unknown_columns: [],
        rows
    };

    previewCache.set(token, sessionPayload);
    return sessionPayload;
}

function getPreviewSession(token) {
    pruneCaches();
    return previewCache.get(token) || null;
}

function consumePreviewSession(token) {
    const s = previewCache.get(token) || null;
    if (s) previewCache.delete(token);
    return s;
}

function createJobRecord(total, mode, fileName, targetSite) {
    pruneCaches();
    const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const job = {
        id,
        createdAt: Date.now(),
        mode,
        file: fileName,
        target_site: targetSite,
        status: 'running',
        total,
        done: 0,
        created: [],
        failed: [],
        error: null
    };
    jobsCache.set(id, job);
    return job;
}

function getJobRecord(id) {
    pruneCaches();
    return jobsCache.get(id) || null;
}

async function buildTemplateWorkbook(siteName = 'Vevaha Marumanam') {
    const wb = new ExcelJS.Workbook();
    wb.creator = siteName;

    const ws = wb.addWorksheet('Members');
    const columns = [
        { header: 'Full Name', key: 'full_name', width: 24 },
        { header: 'Mobile Number', key: 'mobile_number', width: 16 },
        { header: 'Gender', key: 'gender', width: 12 },
        { header: 'DOB', key: 'dob', width: 14 },
        { header: 'Birth Time', key: 'birth_time', width: 12 },
        { header: 'Birth Place', key: 'birth_place', width: 18 },
        { header: 'Height', key: 'height', width: 12 },
        { header: 'District', key: 'district', width: 16 },
        { header: 'Address', key: 'address', width: 28 },
        { header: 'Marital Status', key: 'marital_status', width: 18 },
        { header: 'Caste', key: 'caste', width: 18 },
        { header: 'Subcaste', key: 'subcaste', width: 22 },
        { header: 'Gotra', key: 'gotra', width: 16 },
        { header: 'Rasi', key: 'rasi', width: 14 },
        { header: 'Star', key: 'star', width: 16 },
        { header: 'Education', key: 'education', width: 20 },
        { header: 'Job', key: 'job', width: 20 },
        { header: 'Monthly Income', key: 'monthly_income', width: 16 },
        { header: 'Father Name', key: 'father', width: 20 },
        { header: 'Mother Name', key: 'mother', width: 20 },
        { header: 'Siblings', key: 'siblings', width: 18 },
        { header: 'Property', key: 'property', width: 18 },
        { header: 'Email', key: 'email', width: 24 },
        { header: 'Expectations', key: 'expectations', width: 28 },
        { header: 'Member ID', key: 'member_id', width: 16 }
    ];
    ws.columns = columns;

    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDB2777' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 24;

    const info = wb.addWorksheet('Instructions');
    info.columns = [
        { header: 'Field / Rule', key: 'field', width: 28 },
        { header: 'Details', key: 'details', width: 72 }
    ];
    info.getRow(1).font = { bold: true };
    info.addRows([
        { field: 'Required Columns', details: 'Full Name, Mobile Number (10 digits), Gender (Male or Female). All other columns are optional.' },
        { field: 'District → Member ID Series', details: 'Fill District / City to match a configured Member ID Series automatically, or pick a custom series on the Import page.' },
        { field: 'DOB Format', details: 'Use YYYY-MM-DD (e.g. 1996-05-14) or DD-MM-YYYY (e.g. 14-05-1996). Excel dates are also supported.' },
        { field: 'Member ID Column', details: 'Leave blank to auto-generate from the matching District / Custom series. Fill only if importing pre-assigned IDs.' },
        { field: 'Default Login Password', details: 'Imported members sign in with their Mobile Number + temporary password 123456.' },
        { field: 'Tamil / Bilingual Headers', details: 'Existing Tamil headers like Name (பெயர்), பாலினம், பிறந்த தேதி, கல்வித்தகுதி, வேலை, இராசி, நட்சத்திரம் are also auto-detected.' }
    ]);

    return wb.xlsx.writeBuffer();
}

module.exports = {
    uploadFieldNames: [{ name: 'file', maxCount: 1 }, { name: 'document', maxCount: 1 }, { name: 'databaseFile', maxCount: 1 }],
    cleanPhone,
    normalizeGender,
    parseFlexDate,
    parseFlexTime,
    parseUploadBuffer,
    createPreviewSession,
    createOfflinePreviewSession,
    getPreviewSession,
    consumePreviewSession,
    createJobRecord,
    getJobRecord,
    buildTemplateWorkbook
};
