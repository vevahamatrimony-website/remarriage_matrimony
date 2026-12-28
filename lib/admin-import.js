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

const DROPDOWN_LISTS = {
    on_behalf_of: ['Myself', 'Son', 'Daughter', 'Brother', 'Sister', 'Friend'],
    gender: ['Male', 'Female'],
    height: [
        "4'6\"", "4'7\"", "4'8\"", "4'9\"", "4'10\"", "4'11\"",
        "5'0\"", "5'1\"", "5'2\"", "5'3\"", "5'4\"", "5'5\"", "5'6\"", "5'7\"", "5'8\"", "5'9\"", "5'10\"", "5'11\"",
        "6'0\"", "6'1\"", "6'2\"", "6'3\"", "6'4\"", "6'5\""
    ],
    body_type: ['Slim', 'Average', 'Fit', 'Athletic', 'Heavy'],
    skin_colour: ['Fair', 'Wheatish', 'Dark'],
    disability: ['None', 'Physical', 'Visual', 'Hearing', 'Other'],
    marital_status_standard: ['Never Married', 'Divorce', 'Awaiting Divorce', 'Widow/Widower'],
    marital_status_remarriage: ['Divorced', 'Divorce Case Ongoing', 'Widowed', 'Widower'],
    marital_status_all: ['Never Married', 'Divorced', 'Divorce Case Ongoing', 'Widowed', 'Widower', 'Divorce', 'Awaiting Divorce', 'Widow/Widower'],
    eating_habits: ['Vegetarian only', 'Semi-Vegetarian', 'Non-Vegetarian only', 'Eggetarian', 'Vegan', 'Jain Vegetarian'],
    smoking_habits: ['Never', 'Rarely', 'Often'],
    drinking_habits: ['Never', 'Rarely', 'Often'],
    education: [
        'B.Tech', 'B.E', 'B.Ed', 'B.Sc', 'B.Com', 'B.A', 'BBA', 'BCA',
        'M.Tech', 'M.E', 'M.Ed', 'MBA', 'MCA', 'M.Sc', 'M.Com', 'M.A',
        'MBBS', 'MD', 'MS', 'BDS', 'MDS', 'B.Pharm', 'M.Pharm',
        'LLB', 'LLM', 'CA', 'ICWA', 'CS', 'Diploma', 'Intermediate/12th', 'High School', 'PhD / Doctorate', 'Other'
    ],
    employment_status: ['Working', 'Not Working'],
    occupation: [
        'Software Engineer', 'Doctor', 'Lawyer', 'Teacher', 'Civil Engineer', 'Mechanical Engineer',
        'Manager', 'Accountant', 'Business Owner', 'Consultant', 'Nurse', 'Architect', 'Chef',
        'Electrician', 'Plumber', 'Mechanic', 'Driver', 'Farmer', 'Shopkeeper', 'Artist', 'Writer',
        'Musician', 'Photographer', 'Dancer', 'Actor/Actress', 'Designer', 'Pharmacist', 'Dentist',
        'Banker', 'Insurance Agent', 'Real Estate Agent', 'Sales Representative', 'Marketing Professional',
        'HR Professional', 'Graphic Designer', 'Web Developer', 'Data Analyst', 'Project Manager',
        'Scientist', 'Pilot', 'Flight Attendant', 'Police Officer', 'Armed Forces', 'Journalist',
        'Freelancer', 'Entrepreneur', 'Not Working', 'Other'
    ],
    annual_income: ['< ₹1 Lakh', '₹1–5 Lakhs', '₹5–10 Lakhs', '₹10–25 Lakhs', '₹25+ Lakhs'],
    state: [
        'Tamil Nadu', 'Puducherry', 'Kerala', 'Karnataka', 'Andhra Pradesh', 'Telangana', 'Maharashtra',
        'Gujarat', 'Delhi', 'Uttar Pradesh', 'Madhya Pradesh', 'Rajasthan', 'West Bengal', 'Bihar',
        'Odisha', 'Punjab', 'Haryana', 'Jharkhand', 'Chhattisgarh', 'Assam', 'Goa', 'Himachal Pradesh',
        'Uttarakhand', 'Jammu and Kashmir', 'Chandigarh', 'Tripura', 'Manipur', 'Meghalaya', 'Mizoram',
        'Nagaland', 'Arunachal Pradesh', 'Sikkim', 'Ladakh', 'Lakshadweep', 'Andaman and Nicobar Islands',
        'Dadra and Nagar Haveli and Daman and Diu'
    ],
    parent_status: ['Live', 'Pass Away'],
    father_occupation: ['Businessman', 'Government Employee', 'Private Employee', 'Doctor', 'Engineer', 'Teacher', 'Farmer', 'Retired', 'Other'],
    mother_occupation: ['Housewife', 'Businesswoman', 'Government Employee', 'Private Employee', 'Doctor', 'Engineer', 'Teacher', 'Nurse', 'Retired', 'Other'],
    siblings: ['0', '1', '2', '3', '4', '5', '5+'],
    family_type: ['Joint Family', 'Nuclear Family', 'Extended Family'],
    family_status: ['Middle Class', 'Upper Middle', 'High'],
    family_lifestyle: ['Liberal', 'Moderate', 'Orthodox', 'Traditional'],
    family_values: ['Own House', 'Rental House', 'Other'],
    religion: ['Hindu', 'Muslim', 'Christian', 'Sikh', 'Buddhist', 'Jain', 'Other'],
    caste_all: [
        'No Caste', 'Vishwakarma', 'Brahmin', 'Gramani', 'Gounder', 'Mudaliar', 'Thevar', 'Chettiar',
        'Naidu', 'Nadar', 'Vanniyar', 'Iyer', 'Iyengar', 'Aggarwal', 'Arya Vysya', 'Baniya', 'Bunt',
        'Chaturvedi', 'Dubey', 'Gaud', 'Gowda', 'Gupta', 'Jain', 'Jat', 'Kamma', 'Kapoor', 'Kapu',
        'Kayastha', 'Khatri', 'Kshatriya', 'Kurmi', 'Lingayat', 'Maheshwari', 'Maratha', 'Marwari',
        'Nair', 'Nayak', 'Patel', 'Pillai', 'Rajput', 'Reddy', 'Rohit', 'Saini', 'Sharma', 'Shudra',
        'Sindhi', 'Soni', 'Thakur', 'Tiwari', 'Trivedi', 'Vaishnav', 'Vaishya', 'Varma', 'Vellalar', 'Yadav'
    ],
    vishwakarma_subcastes: [
        'Manu Rishi (Achary – Artisans and Craftsmen)',
        'Maya Rishi (Kanchari – Carpenters and Woodworkers)',
        'Tvastar Rishi (Kamsali – Bronze/Copper Smiths)',
        'Shilpi Rishi (Vadrangi – Stonemasons & Sculptors / Silpi – Stone Carvers)',
        'Visvajna Rishi (Kammalar – Goldsmiths and Metalworkers)'
    ],
    common_subcastes: [
        'Manu Rishi (Achary – Artisans and Craftsmen)',
        'Maya Rishi (Kanchari – Carpenters and Woodworkers)',
        'Tvastar Rishi (Kamsali – Bronze/Copper Smiths)',
        'Shilpi Rishi (Vadrangi – Stonemasons & Sculptors / Silpi – Stone Carvers)',
        'Visvajna Rishi (Kammalar – Goldsmiths and Metalworkers)',
        'Kongu Vellalar Gounder', 'Nagarathar (Nattukottai Chettiar)', 'Agamudayar Mudaliar',
        'Iyer', 'Iyengar', 'Maravar', 'Kallar', 'Balija Naidu', 'Padayachi', 'Saiva Pillai', 'Other'
    ],
    mother_tongue: ['Tamil', 'Telugu', 'Malayalam', 'Kannada', 'Hindi', 'English', 'Marathi', 'Gujarati', 'Bengali', 'Punjabi', 'Urdu', 'Other'],
    gotra: [
        'Agasthi', 'Viswamitra', 'Kashyapa', 'Bharadwaj', 'Vasishtha', 'Gowthama', 'Atri', 'Angirasa',
        'Kaushika', 'Harita', 'Shandilya', 'Jamadagni', 'Kaundinya', 'Bhrigu', 'Parashara', 'Mudgal',
        'Garga', 'Katyayana', 'Sankrityayana', 'Vatsa', 'Upamanyu', 'Srivatsa', 'Maudgalya', 'Kanva',
        'Shaunaka', 'Lohita', 'Sankha', 'Vishnuvardhana', 'Manu', 'Maya', 'Tvastar', 'Shilpi', 'Visvajna', 'Other'
    ],
    rasi: ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricorn', 'Aquarius', 'Pisces'],
    star: [
        'Ashwini', 'Bharani', 'Krittika', 'Rohini', 'Mrigashira', 'Ardra', 'Punarvasu', 'Pushya', 'Ashlesha',
        'Magha', 'Purva Phalguni', 'Uttara Phalguni', 'Hasta', 'Chitra', 'Swati', 'Vishakha', 'Anuradha',
        'Jyeshtha', 'Mula', 'Purva Ashadha', 'Uttara Ashadha', 'Shravana', 'Dhanishta', 'Shatabhisha',
        'Purva Bhadrapada', 'Uttara Bhadrapada', 'Revati'
    ],
    show_on_website: [
        'Vevaha Matrimony Only',
        'Vishwakarma Matrimony Only',
        'Vevaha Marumanam Only',
        'Vevaha + Vishwakarma',
        'Vevaha + Vevaha Marumanam',
        'Vishwakarma + Vevaha Marumanam',
        'All Three Websites'
    ]
};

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
    // Optional legacy explicit ID (not in template)
    ['memberid', 'member_id'], ['profileid', 'member_id'], ['vmid', 'member_id'],
    // Registering On Behalf Of
    ['registeringonbehalfof', 'on_behalf_of'], ['onbehalfof', 'on_behalf_of'], ['behalfof', 'on_behalf_of'], ['relationship', 'on_behalf_of'],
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
    // DOB, Birth time & Birth place, Age
    ['dob', 'dob'], ['dateofbirth', 'dob'], ['birthdate', 'dob'], ['பிறந்ததேதி', 'dob'], ['age', 'age'],
    ['timeofbirth', 'birth_time'], ['birthtime', 'birth_time'], ['பிறந்தநேரம்', 'birth_time'],
    ['placeofbirth', 'birth_place'], ['birthplace', 'birth_place'], ['பிறந்தஇடம்', 'birth_place'],
    // Personal Physical & Lifestyle
    ['height', 'height'], ['heightinchescm', 'height'], ['உயரம்', 'height'],
    ['weight', 'weight'], ['weightkg', 'weight'],
    ['bodytype', 'body_type'], ['skincolour', 'skin_colour'], ['skincomplexion', 'skin_colour'], ['complexion', 'skin_colour'],
    ['disability', 'disability'],
    ['spokenlanguage', 'spoken_language'], ['languages', 'spoken_language'],
    ['eatinghabits', 'eating_habits'], ['diet', 'eating_habits'],
    ['smokinghabits', 'smoking_habits'], ['smoking', 'smoking_habits'],
    ['drinkinghabits', 'drinking_habits'], ['drinking', 'drinking_habits'],
    // Marital Status
    ['maritalstatus', 'marital_status'], ['marriagestatus', 'marital_status'], ['status', 'marital_status'],
    // Location / District / Address
    ['district', 'district'], ['city', 'city'], ['citydistrict', 'city'], ['town', 'city'], ['location', 'city'], ['currentcity', 'city'],
    ['housebuildingnumberstreetname', 'house_street'], ['housestreet', 'house_street'], ['streetname', 'house_street'],
    ['localityorarea', 'address'], ['locality', 'address'], ['area', 'address'],
    ['address', 'address'], ['contactaddress', 'address'], ['contactaddresslocation', 'address'],
    ['state', 'state'], ['pincode', 'pin_code'], ['country', 'country'],
    // Education & Career
    ['education', 'education'], ['qualification', 'education'], ['கல்வித்தகுதி', 'education'],
    ['studiedat', 'studied_at'], ['college', 'studied_at'], ['university', 'studied_at'],
    ['employmentstatus', 'employment_status'], ['employment', 'employment_status'],
    ['jobroles', 'job'], ['job', 'job'], ['occupation', 'job'], ['jobrole', 'job'], ['work', 'job'], ['வேலை', 'job'],
    ['worksat', 'works_at'], ['company', 'works_at'],
    ['annualincome', 'annual_income'], ['monthlyincome', 'annual_income'], ['income', 'annual_income'], ['salary', 'annual_income'],
    // Family Details
    ['fathersname', 'father'], ['fathername', 'father'], ['father', 'father'], ['fathernameoccupation', 'father'],
    ['fatherstatus', 'father_status'],
    ['fathersoccupation', 'father_occupation'], ['fatheroccupation', 'father_occupation'],
    ['mothersname', 'mother'], ['mothername', 'mother'], ['mother', 'mother'], ['mothernameoccupation', 'mother'],
    ['motherstatus', 'mother_status'],
    ['mothersoccupation', 'mother_occupation'], ['motheroccupation', 'mother_occupation'],
    ['numberofsiblings', 'siblings'], ['siblings', 'siblings'],
    ['familytype', 'family_type'], ['familystatus', 'family_status'],
    ['familyslifestyle', 'family_lifestyle'], ['familylifestyle', 'family_lifestyle'],
    ['familyvalues', 'family_values'], ['property', 'property'],
    ['aboutmyself', 'about_myself'], ['about', 'about_myself'],
    // Religion / Astrology
    ['religion', 'religion'],
    ['caste', 'caste'], ['community', 'caste'], ['சமூகப்பிரிவு', 'caste'],
    ['subcaste', 'subcaste'], ['subcommunity', 'subcaste'],
    ['mothertongue', 'mother_tongue'],
    ['gotra', 'gotra'], ['gothram', 'gotra'], ['கோத்ரம்', 'gotra'],
    ['rasi', 'rasi'], ['raasi', 'rasi'], ['இராசி', 'rasi'],
    ['starnakshatra', 'star'], ['star', 'star'], ['nakshatra', 'star'], ['நட்சத்திரம்', 'star'],
    // Cross-site visibility & Plan
    ['showprofileonwebsite', 'show_on_websites'], ['showonwebsite', 'show_on_websites'],
    ['showonwebsites', 'show_on_websites'], ['whichwebsite', 'show_on_websites'],
    ['sharedsites', 'show_on_websites'], ['websitevisibility', 'show_on_websites'],
    ['profilepictureurl', 'profile_picture_url'], ['photourl', 'profile_picture_url'],
    ['jathagamurl', 'jathagam_url'], ['horoscopeurl', 'jathagam_url'],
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
        const d = new Date(Math.round((Math.floor(val) - 25569) * 86400 * 1000));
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
    if (typeof val === 'number' && val >= 0 && val < 1) {
        const totalMins = Math.round(val * 24 * 60);
        const h = Math.floor(totalMins / 60) % 24;
        const m = totalMins % 60;
        return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;
    }
    const str = String(val).trim();
    const ampm = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(AM|PM)$/i);
    if (ampm) {
        let h = parseInt(ampm[1], 10);
        const mer = ampm[4].toUpperCase();
        if (mer === 'PM' && h < 12) h += 12;
        if (mer === 'AM' && h === 12) h = 0;
        return `${String(h).padStart(2, '0')}:${ampm[2]}:${ampm[3] || '00'}`;
    }
    const m = str.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (m) return `${m[1].padStart(2, '0')}:${m[2]}:${m[3] || '00'}`;
    return null;
}

function parseShowOnWebsites(rawVal, adminSiteKey = 'vevaha') {
    const adminSite = ['vevaha', 'vishvakarma', 'remarriage'].includes(adminSiteKey) ? adminSiteKey : 'vevaha';
    const s = String(rawVal || '').trim().toLowerCase();

    if (!s || s === 'current website only' || s === 'current' || s === 'no') {
        return {
            explicit: true,
            shared_sites: [adminSite],
            show_on_vevaha: adminSite === 'vevaha',
            show_on_vishvakarma: adminSite === 'vishvakarma',
            show_on_remarriage: adminSite === 'remarriage',
            resolved_home_site: adminSite
        };
    }

    if (s.includes('all') || s === 'yes' || s === 'both') {
        return {
            explicit: true,
            shared_sites: ['vevaha', 'vishvakarma', 'remarriage'],
            show_on_vevaha: true,
            show_on_vishvakarma: true,
            show_on_remarriage: true,
            resolved_home_site: adminSite
        };
    }

    const picked = [];
    if (s.includes('vevaha matrimony') || (s.includes('vevaha') && !s.includes('marumanam only') && !s.includes('vishwakarma + vevaha marumanam'))) {
        picked.push('vevaha');
    }
    if (s.includes('vishw') || s.includes('visw') || s.includes('kammalar')) {
        picked.push('vishvakarma');
    }
    if (s.includes('marumanam') || s.includes('remarriage') || s.includes('second')) {
        picked.push('remarriage');
    }

    const unique = [...new Set(picked)];
    if (!unique.length) {
        return {
            explicit: true,
            shared_sites: [adminSite],
            show_on_vevaha: adminSite === 'vevaha',
            show_on_vishvakarma: adminSite === 'vishvakarma',
            show_on_remarriage: adminSite === 'remarriage',
            resolved_home_site: adminSite
        };
    }

    return {
        explicit: true,
        shared_sites: unique,
        show_on_vevaha: unique.includes('vevaha'),
        show_on_vishvakarma: unique.includes('vishvakarma'),
        show_on_remarriage: unique.includes('remarriage'),
        resolved_home_site: unique.includes(adminSite) ? adminSite : unique[0]
    };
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
    const idPrefix = siteMeta?.memberIdPrefix || 'VM';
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
        const showFlags = parseShowOnWebsites(raw.show_on_websites, targetSite);
        const rowSite = showFlags.resolved_home_site || targetSite;
        const onlyRemarriage = showFlags.shared_sites.length === 1 && showFlags.shared_sites[0] === 'remarriage';
        const onlyVishwakarma = showFlags.shared_sites.length === 1 && showFlags.shared_sites[0] === 'vishvakarma';

        if (onlyRemarriage || rowSite === 'remarriage') {
            if (msRaw && /never/i.test(msRaw)) {
                reasons.push('Vevaha Marumanam Only requires marital status Divorced, Divorce Case Ongoing, Widowed, or Widower');
            } else if (!msRaw) {
                warnings.push('Marital status empty — will default to Divorced');
            }
        } else if (showFlags.show_on_remarriage && msRaw && /never/i.test(msRaw)) {
            warnings.push('Never Married profile will not appear on Vevaha Marumanam (remarriage only)');
        }

        if ((onlyVishwakarma || rowSite === 'vishvakarma') && raw.caste && !/vishw|visw|kammalar|viswa/i.test(raw.caste)) {
            warnings.push(`Caste "${raw.caste}" will be mapped under Vishwakarma community`);
        }

        if (raw.dob && !parseFlexDate(raw.dob)) {
            warnings.push(`Could not parse Date of Birth "${raw.dob}" — will be left blank`);
        }

        const ok = reasons.length === 0;
        const prefixMap = { vevaha: 'VM', vishvakarma: 'VK', remarriage: 'RM' };
        const effectiveMeta = rowSite === targetSite
            ? siteMeta
            : { memberIdPrefix: prefixMap[rowSite] || 'VM', name: rowSite };
        const seriesInfo = explicitId
            ? { key: 'explicit', prefix: explicitId, label: 'From file' }
            : resolveRowSeries(district, rowSite === targetSite ? seriesCfg : {}, effectiveMeta, customSeries, fixedSeriesKey);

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
                time_of_birth: parseFlexTime(raw.birth_time),
                show_flags: showFlags,
                resolved_home_site: rowSite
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

function colLetter(n) {
    let s = '';
    while (n > 0) {
        const mod = (n - 1) % 26;
        s = String.fromCharCode(65 + mod) + s;
        n = Math.floor((n - 1) / 26);
    }
    return s;
}

function getTemplateColumns(siteKey = 'vevaha') {
    return [
        { header: 'Registering On Behalf Of', key: 'on_behalf_of', width: 22, listKey: 'on_behalf_of' },
        { header: 'Full Name', key: 'full_name', width: 24 },
        { header: 'Gender', key: 'gender', width: 12, listKey: 'gender' },
        { header: 'Date of Birth', key: 'dob', width: 15 },
        { header: 'Time of Birth', key: 'birth_time', width: 14 },
        { header: 'Place of Birth', key: 'birth_place', width: 18 },
        { header: 'Mobile Number', key: 'mobile_number', width: 16 },
        { header: 'Email Address', key: 'email', width: 24 },
        { header: 'Height', key: 'height', width: 12, listKey: 'height', allowCustom: true },
        { header: 'Weight (kg)', key: 'weight', width: 12 },
        { header: 'Body Type', key: 'body_type', width: 14, listKey: 'body_type' },
        { header: 'Skin Colour', key: 'skin_colour', width: 14, listKey: 'skin_colour' },
        { header: 'Disability', key: 'disability', width: 14, listKey: 'disability' },
        { header: 'Marital Status', key: 'marital_status', width: 22, listKey: 'marital_status_all' },
        { header: 'Spoken Language', key: 'spoken_language', width: 18 },
        { header: 'Eating Habits', key: 'eating_habits', width: 20, listKey: 'eating_habits' },
        { header: 'Smoking Habits', key: 'smoking_habits', width: 15, listKey: 'smoking_habits' },
        { header: 'Drinking Habits', key: 'drinking_habits', width: 15, listKey: 'drinking_habits' },
        { header: 'Education', key: 'education', width: 18, listKey: 'education', allowCustom: true },
        { header: 'Studied At', key: 'studied_at', width: 22 },
        { header: 'Employment Status', key: 'employment_status', width: 18, listKey: 'employment_status' },
        { header: 'Job Roles', key: 'job', width: 22, listKey: 'occupation', allowCustom: true },
        { header: 'Works At', key: 'works_at', width: 22 },
        { header: 'Annual Income', key: 'annual_income', width: 16, listKey: 'annual_income' },
        { header: 'House/Building Number & Street Name', key: 'house_street', width: 30 },
        { header: 'Locality or Area', key: 'address', width: 22 },
        { header: 'City', key: 'city', width: 18 },
        { header: 'State', key: 'state', width: 20, listKey: 'state' },
        { header: 'PIN Code', key: 'pin_code', width: 12 },
        { header: "Father's Name", key: 'father', width: 20 },
        { header: 'Father Status', key: 'father_status', width: 14, listKey: 'parent_status' },
        { header: "Father's Occupation", key: 'father_occupation', width: 20, listKey: 'father_occupation', allowCustom: true },
        { header: "Mother's Name", key: 'mother', width: 20 },
        { header: 'Mother Status', key: 'mother_status', width: 14, listKey: 'parent_status' },
        { header: "Mother's Occupation", key: 'mother_occupation', width: 20, listKey: 'mother_occupation', allowCustom: true },
        { header: 'Number of Siblings', key: 'siblings', width: 18, listKey: 'siblings' },
        { header: 'Family Type', key: 'family_type', width: 18, listKey: 'family_type' },
        { header: 'Family Status', key: 'family_status', width: 18, listKey: 'family_status' },
        { header: "Family's Lifestyle", key: 'family_lifestyle', width: 18, listKey: 'family_lifestyle' },
        { header: 'Family Values', key: 'family_values', width: 16, listKey: 'family_values' },
        { header: 'About Myself', key: 'about_myself', width: 28 },
        { header: 'Religion', key: 'religion', width: 14, listKey: 'religion' },
        { header: 'Caste', key: 'caste', width: 18, listKey: 'caste_all', allowCustom: true },
        { header: 'Subcaste', key: 'subcaste', width: 32, listKey: 'common_subcastes', allowCustom: true },
        { header: 'Mother Tongue', key: 'mother_tongue', width: 16, listKey: 'mother_tongue' },
        { header: 'Gotra', key: 'gotra', width: 16, listKey: 'gotra', allowCustom: true },
        { header: 'Rasi', key: 'rasi', width: 16, listKey: 'rasi' },
        { header: 'Star (Nakshatra)', key: 'star', width: 20, listKey: 'star' },
        { header: 'Show Profile On Website', key: 'show_on_websites', width: 30, listKey: 'show_on_website' }
    ];
}

function getCsvTemplateHeader(siteKey = 'vevaha') {
    return getTemplateColumns(siteKey).map(c => `"${c.header.replace(/"/g, '""')}"`).join(',') + '\n';
}

async function buildTemplateWorkbook(siteName = 'Vevaha Matrimony', siteKey = 'vevaha') {
    const wb = new ExcelJS.Workbook();
    wb.creator = siteName;

    const cols = getTemplateColumns(siteKey);
    const ws = wb.addWorksheet('Members', { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = cols.map(c => ({ header: c.header, key: c.key, width: c.width }));

    const headerRow = ws.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDB2777' } };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    headerRow.height = 28;

    // Hidden reference sheet powering Excel dropdown lists (supports >255 char lists cleanly)
    const optSheet = wb.addWorksheet('DropdownOptions', { state: 'hidden' });
    const listCatalogue = {
        ...DROPDOWN_LISTS,
        caste_vishwakarma: ['Vishwakarma']
    };

    const listKeys = [...new Set(cols.map(c => c.listKey).filter(Boolean))];
    const formulaMap = {};
    listKeys.forEach((lk, idx) => {
        const values = listCatalogue[lk] || [];
        if (!values.length) return;
        const cNum = idx + 1;
        const letter = colLetter(cNum);
        optSheet.getCell(1, cNum).value = lk;
        values.forEach((val, rIdx) => {
            optSheet.getCell(rIdx + 2, cNum).value = val;
        });
        formulaMap[lk] = `=DropdownOptions!$${letter}$2:$${letter}$${values.length + 1}`;
    });

    // Attach Excel data-validation dropdowns to rows 2..1001
    cols.forEach((c, idx) => {
        if (!c.listKey || !formulaMap[c.listKey]) return;
        const letter = colLetter(idx + 1);
        ws.dataValidations.add(`${letter}2:${letter}1001`, {
            type: 'list',
            allowBlank: true,
            showDropDown: false,
            showErrorMessage: !c.allowCustom,
            errorStyle: c.allowCustom ? 'warning' : 'stop',
            errorTitle: c.allowCustom ? 'Custom Value' : 'Select from list',
            error: c.allowCustom
                ? 'You can pick from the dropdown list or enter a custom value.'
                : `Please select a valid value from the ${c.header} dropdown.`,
            formulae: [formulaMap[c.listKey]]
        });
    });

    const info = wb.addWorksheet('Instructions');
    info.columns = [
        { header: 'Field / Rule', key: 'field', width: 32 },
        { header: 'Details', key: 'details', width: 78 }
    ];
    info.getRow(1).font = { bold: true };
    info.addRows([
        { field: 'Required Columns', details: 'Full Name, Mobile Number (10 digits), Gender (Male or Female). All other columns are optional.' },
        { field: 'Dropdown Columns', details: 'Click any cell in dropdown columns (Gender, Height, Body Type, Marital Status, Job Roles, State, Caste, Subcaste, Rasi, Star, Show Profile On Website, etc.) to pick options matching the website registration page.' },
        { field: 'Show Profile On Website', details: 'Pick "Vevaha Matrimony Only", "Vishwakarma Matrimony Only", "Vevaha Marumanam Only", "Vevaha + Vishwakarma", "Vevaha + Vevaha Marumanam", "Vishwakarma + Vevaha Marumanam", or "All Three Websites". Leave blank to show only on the website selected in your Admin Panel.' },
        { field: 'Member ID (Auto-Generated)', details: 'Member IDs are generated automatically from your City / District series or Custom Series configuration—do not enter Member IDs manually.' },
        { field: 'Date of Birth Format', details: 'Use YYYY-MM-DD (e.g. 1996-05-14) or DD-MM-YYYY (e.g. 14-05-1996).' },
        { field: 'First Login & KYC Flow', details: 'After import, SMS credentials (Mobile + password 123456) are sent. On first login, members are prompted to complete KYC document verification first.' }
    ]);

    return wb.xlsx.writeBuffer();
}

module.exports = {
    uploadFieldNames: [{ name: 'file', maxCount: 1 }, { name: 'document', maxCount: 1 }, { name: 'databaseFile', maxCount: 1 }],
    cleanPhone,
    normalizeGender,
    parseFlexDate,
    parseFlexTime,
    parseShowOnWebsites,
    parseUploadBuffer,
    createPreviewSession,
    createOfflinePreviewSession,
    getPreviewSession,
    consumePreviewSession,
    createJobRecord,
    getJobRecord,
    getTemplateColumns,
    getCsvTemplateHeader,
    buildTemplateWorkbook
};
