/* Shared Caste -> Subcaste options across Registration, Account Settings, and Admin Panels */
(function (global) {
    'use strict';

    var VISHWAKARMA_SUBCASTES = [
        'Manu Rishi (Achary – Artisans and Craftsmen)',
        'Maya Rishi (Kanchari – Carpenters and Woodworkers)',
        'Tvastar Rishi (Kamsali – Bronze/Copper Smiths)',
        'Shilpi Rishi (Vadrangi – Stonemasons & Sculptors / Silpi – Stone Carvers)',
        'Visvajna Rishi (Kammalar – Goldsmiths and Metalworkers)'
    ];

    var CASTE_SUBCASTES = {
        'No Caste': ['No Subcaste', 'Not Applicable'],
        'Vishwakarma': VISHWAKARMA_SUBCASTES,
        'Brahmin': ['Iyer', 'Iyengar', 'Smartha', 'Madhwa', 'Namboodiri', 'Deshastha', 'Kokanastha / Chitpavan', 'Gaur', 'Saraswat', 'Kanyakubja', 'Maithil', 'Other'],
        'Gramani': ['Nadar Gramani', 'Shanar Gramani', 'Kongu Gramani', 'Other'],
        'Gounder': ['Kongu Vellalar Gounder', 'Vettuva Gounder', 'Kurumba Gounder', 'Urali Gounder', 'Nattu Gounder', 'Okkiliyar Gounder', 'Pannaiyar Gounder', 'Other'],
        'Mudaliar': ['Agamudayar Mudaliar', 'Arcot Mudaliar', 'Thuluva Vellalar Mudaliar', 'Sengunthar / Kaikolar', 'Kondaikatti Vellalar', 'Poonamallee Mudaliar', 'Saiva Mudaliar', 'Isai Vellalar', 'Other'],
        'Thevar': ['Maravar', 'Kallar', 'Agamudayar', 'Piramalai Kallar', 'Ambalakarar', 'Servar', 'Other'],
        'Chettiar': ['Nagarathar (Nattukottai Chettiar)', 'Devanga Chettiar', 'Vaniya Chettiar', '24 Manai Telugu Chettiar', 'Soliya Chettiar', 'Sadhu Chettiar', 'Beri Chettiar', 'Elur Chettiar', 'Arya Vysya Chettiar', 'Other'],
        'Naidu': ['Balija Naidu', 'Gavara Naidu', 'Kamma Naidu', 'Kapu Naidu', 'Muthuraja Naidu', 'Vaduga Naidu', 'Golla / Yadava Naidu', 'Raju Naidu', 'Other'],
        'Nadar': ['Gramani Nadar', 'Kongu Nadar', 'Nattathi Nadar', 'Karukku Mattai Nadar', 'Maraikayar Nadar', 'Other'],
        'Vanniyar': ['Padayachi', 'Gounder (Vanniyar)', 'Naicker (Vanniyar)', 'Palli', 'Reddiar (Vanniyar)', 'Arasu', 'Other'],
        'Iyer': ['Vadama', 'Brihatcharanam', 'Vathima', 'Ashtasahasram', 'Sankethi', 'Gurukkal / Adi Saiva', 'Dikshitar', 'Kaniyalar', 'Other'],
        'Iyengar': ['Vadakalai', 'Thenkalai', 'Hebbar', 'Mandyam', 'Pancharatra', 'Vaikhanasa', 'Other'],
        'Aggarwal': ['Bisa', 'Dasa', 'Garg', 'Goyal', 'Bansal', 'Kansal', 'Singhal', 'Mittal', 'Jindal', 'Tayal', 'Other'],
        'Agrawal': ['Bisa', 'Dasa', 'Garg', 'Goyal', 'Bansal', 'Kansal', 'Singhal', 'Mittal', 'Jindal', 'Tayal', 'Other'],
        'Arya Vysya': ['Gavara', 'Kalinga', 'Trivarnika', 'Vegivada', 'Other'],
        'Baniya': ['Agarwal', 'Gupta', 'Maheshwari', 'Oswal', 'Khandelwal', 'Porwal', 'Jaiswal', 'Modi', 'Other'],
        'Bunt': ['Nadavaru', 'Masadika', 'Parivara', 'Other'],
        'Chaturvedi': ['Mathura Chaturvedi', 'Kanyakubja', 'Saryuparin', 'Other'],
        'Dubey': ['Saryuparin', 'Kanyakubja', 'Gaur', 'Sanadhya', 'Other'],
        'Gaud': ['Adi Gaur', 'Gurjar Gaur', 'Brahma Gaud', 'Sanadhya', 'Other'],
        'Gowda': ['Vokkaliga', 'Gangadikara', 'Morasu', 'Kunchitiga', 'Hallikar', 'Namadhari', 'Gowda Kuruba', 'Other'],
        'Gupta': ['Agarwal', 'Agrahari', 'Khandelwal', 'Barnwal', 'Jaiswal', 'Kasaundhan', 'Halwai', 'Other'],
        'Jain': ['Digambara', 'Svetambara', 'Terapanthi', 'Sthanakvasi', 'Oswal', 'Porwal', 'Khandelwal', 'Agarwal Jain', 'Other'],
        'Jat': ['Hindu Jat', 'Sikh Jat (Jatt)', 'Deswali', 'Dhillon', 'Gill', 'Sandhu', 'Malik', 'Chaudhary', 'Other'],
        'Kamma': ['Kamma Naidu', 'Chowdary', 'Gampa Kamma', 'Illuvellani', 'Gajula', 'Other'],
        'Kapoor': ['Khatri Kapoor', 'Khanna', 'Malhotra', 'Sethi', 'Bedi', 'Other'],
        'Kapu': ['Telaga', 'Balija', 'Ontari', 'Munnuru Kapu', 'Turpu Kapu', 'Gavara', 'Other'],
        'Kayastha': ['Srivastava', 'Saxena', 'Mathur', 'Bhatnagar', 'Nigam', 'Gaur', 'Kulshreshtha', 'Ambastha', 'Karana', 'Other'],
        'Khatri': ['Khanna', 'Kapoor', 'Malhotra', 'Mehra', 'Chopra', 'Sethi', 'Arora', 'Sarin', 'Tandon', 'Other'],
        'Kshatriya': ['Rajput', 'Maratha', 'Raju', 'Suryavanshi', 'Chandravanshi', 'Agnivanshi', 'Other'],
        'Kurmi': ['Awadhiya', 'Ghamaila', 'Patel Kurmi', 'Jaiswar', 'Kudmi', 'Chanau', 'Gangwar', 'Other'],
        'Lingayat': ['Banajiga', 'Panchamasali', 'Sadar', 'Jangama', 'Nonaba', 'Gowda Lingayat', 'Adi Banajiga', 'Reddy Lingayat', 'Other'],
        'Maheshwari': ['Didu Maheshwari', 'Bisa', 'Kacholiya', 'Other'],
        'Maratha': ['96 Kuli Maratha', 'Kunbi', 'Deshmukh', 'Deshastha Maratha', 'Other'],
        'Marwari': ['Agarwal', 'Maheshwari', 'Oswal', 'Khandelwal', 'Brahmin Marwari', 'Other'],
        'Nair': ['Kiriyathil', 'Illathu', 'Swaroopathil', 'Menon', 'Pillai', 'Kurup', 'Panicker', 'Nambiar', 'Other'],
        'Nayak': ['Beda Nayak', 'Valmiki Nayak', 'Muthuraja Nayak', 'Lambadi', 'Other'],
        'Patel': ['Leuva Patel', 'Kadva Patel', 'Anjana Chaudhary', 'Matia', 'Patidar', 'Other'],
        'Pillai': ['Saiva Pillai', 'Karkathar Pillai', 'Soliya Vellalar', 'Thondaimandala Vellalar', 'Nanjil Vellalar', 'Illathu Pillai', 'Pannaiyar Pillai', 'Other'],
        'Rajput': ['Chauhan', 'Rathore', 'Sisodia', 'Solanki', 'Parmar', 'Jadeja', 'Suryavanshi', 'Chandravanshi', 'Kachwaha', 'Tomar', 'Other'],
        'Reddy': ['Motati', 'Pakanati', 'Pedakanti', 'Velanati', 'Desuru', 'Ganjam', 'Kona', 'Sajjana', 'Kapu Reddy', 'Other'],
        'Rohit': ['Chamar', 'Ravidasia', 'Ramdasia', 'Other'],
        'Saini': ['Shoorsaini', 'Mali', 'Bhagirathi Saini', 'Other'],
        'Sharma': ['Gaur', 'Kanyakubja', 'Saraswat', 'Sanadhya', 'Maithil', 'Saryuparin', 'Other'],
        'Shudra': ['Yadava', 'Kurmi', 'Kamma', 'Other'],
        'Sindhi': ['Amil', 'Bhaibund', 'Lohana', 'Sahiti', 'Shikarpuri', 'Larai', 'Other'],
        'Soni': ['Mairh Kshatriya', 'Shrimali', 'Gurjar Soni', 'Pattar / Viswakarma Soni', 'Other'],
        'Thakur': ['Rajput Thakur', 'Bhumihar', 'Kshatriya', 'Brahmin Thakur', 'Other'],
        'Tiwari': ['Kanyakubja', 'Saryuparin', 'Gaur', 'Maithil', 'Other'],
        'Trivedi': ['Kanyakubja', 'Modh', 'Audichya', 'Nagar', 'Other'],
        'Vaishnav': ['Bairagi', 'Ramanandi', 'Pushtimargiya', 'Gaudiya', 'Swaminarayan', 'Nimbargi', 'Other'],
        'Vaishya': ['Arya Vysya', 'Komati', 'Baniya', 'Vellalar Chetty', 'Agarwal', 'Maheshwari', 'Other'],
        'Varma': ['Kshatriya Varma', 'Kayastha Varma', 'Kurmi Varma', 'Vishwakarma', 'Other'],
        'Vellalar': ['Thuluva Vellalar', 'Kongu Vellalar', 'Saiva Vellalar', 'Soliya Vellalar', 'Karkathar', 'Kondaikatti Vellalar', 'Tondaimandala Vellalar', 'Veerakodi Vellalar', 'Arcot Vellalar', 'Other'],
        'Yadav': ['Konar / Idaiyar', 'Ahir', 'Golla', 'Gwala', 'Nandvanshi', 'Yaduvanshi', 'Krishnauth', 'Manjrauth', 'Other']
    };

    function isVishwakarmaCaste(caste) {
        return /vishwakarma|viswakarma|vishwagarma|viswagarma|kammalar/i.test(String(caste || ''));
    }

    function getSubcasteOptionsForCaste(caste, opts) {
        opts = opts || {};
        if (opts.isVishwakarmaSite || isVishwakarmaCaste(caste)) {
            return VISHWAKARMA_SUBCASTES.slice();
        }
        var raw = String(caste || '').trim();
        if (!raw) return ['Other'];
        if (CASTE_SUBCASTES[raw]) return CASTE_SUBCASTES[raw].slice();
        var lower = raw.toLowerCase();
        for (var key in CASTE_SUBCASTES) {
            if (Object.prototype.hasOwnProperty.call(CASTE_SUBCASTES, key) && key.toLowerCase() === lower) {
                return CASTE_SUBCASTES[key].slice();
            }
        }
        return ['Other'];
    }

    function populateSubcasteSelect(selectEl, caste, currentVal, opts) {
        if (!selectEl) return;
        opts = opts || {};
        var isVish = !!(opts.isVishwakarmaSite || isVishwakarmaCaste(caste));
        var list = getSubcasteOptionsForCaste(caste, opts);
        var val = currentVal != null ? String(currentVal).trim() : '';

        var placeholder = opts.placeholder || (isVish ? 'Select Vishwakarma Sub-caste' : (caste ? 'Select Subcaste' : 'Select Subcaste (choose Caste or Other)'));
        selectEl.innerHTML = '';

        var defOpt = document.createElement('option');
        defOpt.value = '';
        defOpt.textContent = placeholder;
        selectEl.appendChild(defOpt);

        var matched = '';
        for (var i = 0; i < list.length; i++) {
            var item = list[i];
            var opt = document.createElement('option');
            opt.value = item;
            opt.textContent = item;
            if (val && (item.toLowerCase() === val.toLowerCase() || item.toLowerCase().indexOf(val.toLowerCase() + ' (') === 0)) {
                matched = item;
            }
            selectEl.appendChild(opt);
        }

        if (val && !matched && opts.preserveUnknown !== false) {
            var customOpt = document.createElement('option');
            customOpt.value = val;
            customOpt.textContent = val;
            selectEl.appendChild(customOpt);
            matched = val;
        }

        selectEl.value = matched;
    }

    global.VISHWAKARMA_SUBCASTES = VISHWAKARMA_SUBCASTES;
    global.CASTE_SUBCASTES = CASTE_SUBCASTES;
    global.isVishwakarmaCaste = isVishwakarmaCaste;
    global.getSubcasteOptionsForCaste = getSubcasteOptionsForCaste;
    global.populateSubcasteSelect = populateSubcasteSelect;
})(typeof window !== 'undefined' ? window : globalThis);
