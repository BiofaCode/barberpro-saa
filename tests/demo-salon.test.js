/**
 * The App Store demo salon never sends e-mails or SMS to its (invented)
 * clients, and a prepaid SMS credit is refunded (result flagged as test).
 */
jest.mock('../db', () => ({ connectDB: jest.fn(), seedIfEmpty: jest.fn() }));
const { isDemoSalon } = require('../lib/demo');

const mockSend = jest.fn().mockResolvedValue({ data: { id: 'x' } });
jest.mock('resend', () => ({ Resend: jest.fn(() => ({ emails: { send: mockSend } })) }));
const mockCreate = jest.fn().mockResolvedValue({ sid: 'SM1' });
jest.mock('twilio', () => jest.fn(() => ({ messages: { create: mockCreate } })));

process.env.RESEND_API_KEY = 're_test';
process.env.TWILIO_ACCOUNT_SID = 'AC_test';
process.env.TWILIO_AUTH_TOKEN = 'token';
process.env.TWILIO_PHONE_NUMBER = '+41000000000';
delete process.env.TWILIO_TEST_MODE;

const email = require('../email');
const sms = require('../sms');

const demo = { _id: 'd1', slug: 'kreno-demo', name: 'Kreno Demo' };
const real = { _id: 's1', slug: 'dacutzz', name: 'Da Cutzz', demoSeed: 'seed-dacutzz' };
const booking = { _id: 'b1', clientName: 'Sophie', clientEmail: 'sophie@example.com', clientPhone: '079 123 45 67', date: '2026-12-20', time: '10:00', serviceName: 'Coupe' };

beforeEach(() => jest.clearAllMocks());

test('isDemoSalon: slug kreno-demo or isDemo flag only', () => {
    expect(isDemoSalon(demo)).toBe(true);
    expect(isDemoSalon({ slug: 'autre', isDemo: true })).toBe(true);
    expect(isDemoSalon(real)).toBe(false); // demoSeed marks seeded real salons, not the demo
    expect(isDemoSalon(null)).toBe(false);
});

test('demo salon: no booking e-mail, no SMS', async () => {
    await email.sendBookingConfirmation(booking, demo, 'https://x/cancel', 'https://x/receipt');
    await email.sendReminderEmail(booking, demo);
    await email.sendCancellationConfirmation(booking, demo);
    await email.sendCancellationAlertToOwner(booking, demo, 'demo@kreno.ch');
    await email.sendRescheduleEmail(booking, demo);
    await email.sendReviewRequestEmail(booking, demo, 'https://x/review');
    await email.sendEmployeeBookingNotification(booking, demo, 'lea@kreno-demo.ch');
    const r = await sms.sendSMSConfirmation(booking, demo);
    await sms.sendSMSReminder(booking, demo);
    await sms.sendSMSCancellation(booking, demo);
    await sms.sendSMSReschedule(booking, demo);
    await sms.sendSMSOwnerNotification(booking, demo, '079 000 00 00');
    expect(mockSend).not.toHaveBeenCalled();
    expect(mockCreate).not.toHaveBeenCalled();
    expect(r).toEqual(expect.objectContaining({ test: true })); // credit refunded
});

test('a real salon still sends e-mails and SMS', async () => {
    await email.sendBookingConfirmation(booking, real, 'https://x/cancel', 'https://x/receipt');
    const r = await sms.sendSMSConfirmation(booking, real);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(r.success).toBe(true);
});
