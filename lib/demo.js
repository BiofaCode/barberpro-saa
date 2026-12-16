// The App Store demo salon (scripts/seed-demo.js) is used by Apple reviewers
// and for screenshots: its clients' e-mails and phone numbers are invented and
// may belong to real people, so it never sends client or staff messages.
const DEMO_SLUG = 'kreno-demo';

function isDemoSalon(salon) {
    return !!salon && (salon.isDemo === true || salon.slug === DEMO_SLUG);
}

// Wraps a sender whose argument at `salonArg` is the salon: skipped (and
// reported as a test send, so a prepaid SMS credit is refunded) for the demo.
function skipForDemo(fn, salonArg = 1) {
    return async function (...args) {
        if (isDemoSalon(args[salonArg])) {
            console.log(`  [DEMO] ${fn.name} skipped (demo salon)`);
            return { success: true, test: true, demo: true };
        }
        return fn.apply(this, args);
    };
}

module.exports = { DEMO_SLUG, isDemoSalon, skipForDemo };
