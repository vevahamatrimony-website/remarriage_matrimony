/**
 * Site Identity & Rules Configuration — Remarriage Matrimony
 */
module.exports = {
    siteKey: process.env.SITE_KEY || 'remarriage',
    siteName: process.env.SITE_NAME || 'Remarriage Matrimony',
    shortName: 'RemarriageMatrimony',
    domain: process.env.FRONTEND_URL || 'https://www.remarriagematrimony.com',
    memberIdPrefix: process.env.MEMBER_ID_PREFIX || 'RM',
    supportEmail: process.env.SMTP_USER || 'support@remarriagematrimony.com',
    supportPhone: process.env.SUPPORT_PHONE || '+91 9487161672',
    communityRestriction: {
        enabled: false // Open to all castes
    },
    remarriageRules: {
        enabled: true,
        allowedMaritalStatuses: ['Divorced', 'Divorce Case Ongoing', 'Widowed', 'Widower'],
        allowedNormalizedKeys: ['divorced', 'divorce-case-ongoing', 'widowed', 'widower'],
        ongoingStatuses: ['divorce-case-ongoing', 'divorce case ongoing', 'awaiting-divorce', 'awaiting divorce'],
        divorcedStatuses: ['divorced', 'divorce'],
        widowedStatuses: ['widowed', 'widower', 'widow-widower'],
        forbiddenStatuses: ['never-married', 'never married', 'first-marriage', 'unmarried', 'single']
    }
};
