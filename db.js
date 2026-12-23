/* ============================================
   Database Adapter - MongoDB Atlas
   ============================================ */

const { MongoClient, ObjectId } = require('mongodb');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

// ---- Connection ----
if (!process.env.MONGODB_URI) {
    if (process.env.NODE_ENV === 'production') {
        console.error('🚨 CRITICAL: MONGODB_URI environment variable is not set! Refusing to start.');
        process.exit(1);
    }
    console.warn('⚠️  MONGODB_URI not set — please set MONGODB_URI in your environment variables.');
    process.exit(1);
}
const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = 'salonpro';

let client;
let dbInstance;

async function connectDB() {
    if (dbInstance) return dbInstance;

    console.log('🔌 Connecting to MongoDB Atlas...');
    console.log('   URI:', MONGO_URI.replace(/\/\/([^:]+):([^@]+)@/, '//$1:****@'));

    try {
        client = new MongoClient(MONGO_URI, {
            serverSelectionTimeoutMS: 10000,
            connectTimeoutMS: 10000,
            // The driver otherwise loads `os` with a dynamic import(), which
            // Jest cannot run: the handshake then lacks its client metadata
            // and MongoDB refuses the connection. Same module, explicitly.
            runtimeAdapters: { os: require('os') },
        });
        await client.connect();
        dbInstance = client.db(DB_NAME);

        // Quick ping to verify connection
        await dbInstance.command({ ping: 1 });
        console.log('✅ Connected to MongoDB Atlas - database:', DB_NAME);

        // Create indexes for performance
        await dbInstance.collection('owners').createIndex({ email: 1 });
        await dbInstance.collection('owners').createIndex({ salon: 1 });
        await dbInstance.collection('employees').createIndex({ email: 1 });
        await dbInstance.collection('employees').createIndex({ salon: 1 });
        await dbInstance.collection('salons').createIndex({ slug: 1 }, { unique: true });
        await dbInstance.collection('salons').createIndex({ 'referral.code': 1 }, { sparse: true });
        await dbInstance.collection('clients').createIndex({ salon: 1 });
        await dbInstance.collection('bookings').createIndex({ salon: 1, date: -1 });
        await dbInstance.collection('pushTokens').createIndex({ token: 1 }, { unique: true });
        await dbInstance.collection('pushTokens').createIndex({ owner: 1 });
        console.log('📇 Indexes created');

        return dbInstance;
    } catch (err) {
        console.error('❌ MongoDB connection failed:', err.message);
        console.error('   Check: 1) MONGODB_URI env var 2) Atlas IP whitelist (allow 0.0.0.0/0) 3) User/password');
        throw err;
    }
}

function getDB() {
    if (!dbInstance) throw new Error('Database not connected. Call connectDB() first.');
    return dbInstance;
}

function genId() { return crypto.randomBytes(12).toString('hex'); }

// Helper: convert _id for compatibility (our API uses string _id)
function withStringId(doc) {
    if (!doc) return null;
    if (doc._id && typeof doc._id === 'object') doc._id = doc._id.toString();
    return doc;
}

// ============ SEED DATA ============
async function seedIfEmpty() {
    const db = getDB();
    const salonCount = await db.collection('salons').countDocuments();
    if (salonCount > 0) return; // Already has data

    console.log('🌱 Seeding initial data...');
    const salonId = genId();
    const ownerId = genId();
    const emp1Id = genId();
    const emp2Id = genId();
    const hashedPassword = await bcrypt.hash('salon123', 10);

    await db.collection('salons').insertOne({
        _id: salonId,
        slug: 'salon-premium-paris',
        name: 'Salon Premium Paris',
        description: 'Institut de beauté et coiffure premium au cœur de Paris',
        address: '12 Rue de la Beauté, 75001 Paris',
        phone: '06 12 34 56 78',
        email: 'contact@salon.fr',
        plan: 'pro', // starter, pro, premium
        logo: '',
        branding: {
            primaryColor: '#6366F1',
            accentColor: '#818CF8',
            heroTitle: "L'Art de la Beauté & du Bien-être",
            heroSubtitle: 'Excellence, style et précision',
        },
        services: [
            { _id: genId(), name: 'Coupe & Brushing', icon: '💆‍♀️', price: 45, duration: 45, description: 'Soin, coupe sur mesure et brushing', active: true },
            { _id: genId(), name: 'Coloration', icon: '🎨', price: 65, duration: 60, description: 'Coloration professionnelle', active: true },
            { _id: genId(), name: 'Manucure Premium', icon: '💅', price: 35, duration: 45, description: 'Soin complet des mains', active: true },
            { _id: genId(), name: 'Coupe Homme', icon: '✂️', price: 25, duration: 30, description: 'Coupe classique', active: true },
            { _id: genId(), name: 'Soin Visage', icon: '✨', price: 50, duration: 45, description: 'Traitement éclat et hydratation', active: true },
            { _id: genId(), name: 'Épilation', icon: '🌸', price: 20, duration: 25, description: 'Zone au choix', active: true },
        ],
        hours: {
            lundi: { open: '09:00', close: '19:00' },
            mardi: { open: '09:00', close: '19:00' },
            mercredi: { open: '09:00', close: '19:00' },
            jeudi: { open: '09:00', close: '19:00' },
            vendredi: { open: '09:00', close: '19:00' },
            samedi: { open: '09:00', close: '18:00' },
        },
        subscription: { plan: 'premium', status: 'active', price: 49.90 },
        smsReminders: { enabled: false, status: 'En développement' },
        rating: 4.9,
        reviewCount: 125,
        active: true,
        createdAt: new Date().toISOString(),
    });

    await db.collection('owners').insertOne({
        _id: ownerId,
        salon: salonId,
        name: 'Ahmed Mansouri',
        email: 'demo@salon.ch',
        password: hashedPassword,
        phone: '06 12 34 56 78',
        role: 'owner',
    });

    await db.collection('employees').insertMany([
        { _id: emp1Id, salon: salonId, name: 'Ahmed Mansouri', email: 'ahmed@elitebarber.fr', specialties: ['Coupe', 'Barbe', 'Coloration'], active: true },
        { _id: emp2Id, salon: salonId, name: 'Karim Benali', email: 'karim@elitebarber.fr', specialties: ['Coupe', 'Barbe'], active: true },
    ]);

    console.log('✅ Seed data inserted');
}

// ============ ADAPTER ============

const db = {
    // ---- Init ----
    connectDB,
    seedIfEmpty,

    // ---- Salons ----
    async findSalons(query = {}) {
        return (await getDB().collection('salons').find(query).toArray());
    },
    async findSalonById(id) {
        return await getDB().collection('salons').findOne({ _id: id });
    },
    async findSalonBySlug(slug) {
        return await getDB().collection('salons').findOne({ slug });
    },
    async createSalon(data) {
        const salon = { _id: genId(), ...data, createdAt: new Date().toISOString() };
        await getDB().collection('salons').insertOne(salon);
        return salon;
    },
    // Atomic: reserves one SMS credit only if the balance is > 0 (no race, no overdraft).
    async consumeSmsCredit(salonId) {
        const r = await getDB().collection('salons').updateOne({ _id: salonId, smsCredits: { $gt: 0 } }, { $inc: { smsCredits: -1 } });
        return r.modifiedCount === 1;
    },
    async refundSmsCredit(salonId) {
        await getDB().collection('salons').updateOne({ _id: salonId }, { $inc: { smsCredits: 1 } });
    },
    async updateSalon(id, updates) {
        await getDB().collection('salons').updateOne({ _id: id }, { $set: updates });
        return await getDB().collection('salons').findOne({ _id: id });
    },
    async deleteSalon(id) {
        await getDB().collection('salons').deleteOne({ _id: id });
        await getDB().collection('owners').deleteMany({ salon: id });
        await getDB().collection('employees').deleteMany({ salon: id });
        await getDB().collection('clients').deleteMany({ salon: id });
        await getDB().collection('bookings').deleteMany({ salon: id });
    },

    // ---- Owners ----
    async findOwners(query = {}) {
        return await getDB().collection('owners').find(query).toArray();
    },
    async findOwnerByEmail(email) {
        return await getDB().collection('owners').findOne({ email: String(email ?? '').toLowerCase() });
    },
    async findOwnerBySalon(salonId) {
        return await getDB().collection('owners').findOne({ salon: salonId });
    },
    async findOwnerById(id) {
        return await getDB().collection('owners').findOne({ _id: id });
    },
    async createOwner(data) {
        const pwd = await bcrypt.hash(data.password, 10);
        const owner = { _id: genId(), ...data, password: pwd, email: data.email.toLowerCase() };
        await getDB().collection('owners').insertOne(owner);
        return owner;
    },
    async comparePassword(owner, password) {
        return bcrypt.compare(password, owner.password);
    },
    ownerToJSON(owner) {
        const o = { ...owner };
        delete o.password;
        return o;
    },
    async deleteOwner(id) {
        await getDB().collection('owners').deleteOne({ _id: id });
    },
    async updateOwner(id, updates) {
        if (updates.password) {
            updates.password = await bcrypt.hash(updates.password, 10);
        }
        await getDB().collection('owners').updateOne({ _id: id }, { $set: updates });
        return await getDB().collection('owners').findOne({ _id: id });
    },

    // ---- Employees ----
    async findEmployees(query = {}) {
        return await getDB().collection('employees').find(query).toArray();
    },
    async findEmployeeByEmail(email) {
        return await getDB().collection('employees').findOne({ email: String(email ?? '').toLowerCase() });
    },
    async findEmployeeById(id) {
        return await getDB().collection('employees').findOne({ _id: id });
    },
    async createEmployee(data) {
        let pwd = null;
        if (data.password) {
            pwd = await bcrypt.hash(data.password, 10);
        }
        
        let defaultHours = {
            lundi: { open: '09:00', close: '19:00' },
            mardi: { open: '09:00', close: '19:00' },
            mercredi: { open: '09:00', close: '19:00' },
            jeudi: { open: '09:00', close: '19:00' },
            vendredi: { open: '09:00', close: '19:00' },
            samedi: { open: '09:00', close: '18:00' },
        };
        try {
            const salon = await getDB().collection('salons').findOne({ _id: data.salon });
            if (salon && salon.hours) {
                defaultHours = salon.hours;
            }
        } catch (err) {}

        const emp = {
            _id: genId(),
            ...data,
            hours: data.hours || defaultHours,
            email: data.email ? data.email.toLowerCase() : '',
            password: pwd,
            active: true,
        };
        await getDB().collection('employees').insertOne(emp);
        return emp;
    },
    async updateEmployee(id, updates) {
        if (updates.password) {
            updates.password = await bcrypt.hash(updates.password, 10);
        }
        await getDB().collection('employees').updateOne({ _id: id }, { $set: updates });
        return await getDB().collection('employees').findOne({ _id: id });
    },
    async compareEmployeePassword(emp, password) {
        if (!emp.password) return false;
        return bcrypt.compare(password, emp.password);
    },
    employeeToJSON(emp) {
        const e = { ...emp };
        delete e.password;
        return e;
    },
    // A signed employee token stays valid 30 days: it is only honoured while
    // the employee still exists, is active and belongs to the token's salon.
    async employeeSessionValid(id, salonId) {
        if (!id || typeof id !== 'string') return false;
        const emp = await getDB().collection('employees').findOne({ _id: id }, { projection: { salon: 1, active: 1 } });
        return !!emp && emp.active !== false && String(emp.salon) === String(salonId);
    },
    async deleteEmployee(id) {
        await getDB().collection('employees').deleteOne({ _id: id });
    },

    // ---- Clients ----
    async findClients(query = {}) {
        return await getDB().collection('clients').find(query).toArray();
    },
    async findOrCreateClient(salonId, data) {
        const col = getDB().collection('clients');

        // Build query conditions for matching existing client
        const conditions = [];
        if (data.email) conditions.push({ email: data.email });
        if (data.phone) conditions.push({ phone: data.phone });

        let client = null;
        if (conditions.length > 0) {
            client = await col.findOne({ salon: salonId, $or: conditions });
        }

        if (!client) {
            client = { _id: genId(), salon: salonId, name: data.name, email: data.email || '', phone: data.phone || '', totalBookings: 0, totalSpent: 0 };
            await col.insertOne(client);
        }

        await col.updateOne({ _id: client._id }, {
            $inc: { totalBookings: 1, totalSpent: data.price || 0 },
            $set: { lastVisit: new Date().toISOString() },
        });

        return await col.findOne({ _id: client._id });
    },
    // Client ajouté sans rendez-vous (inscription à la carte de fidélité).
    async createClient(salonId, { name, email, phone }) {
        const client = { _id: genId(), salon: salonId, name, email: email || '', phone: phone || '', totalBookings: 0, totalSpent: 0, source: 'loyalty', createdAt: new Date().toISOString() };
        await getDB().collection('clients').insertOne(client);
        return client;
    },
    async findClientById(id) {
        return await getDB().collection('clients').findOne({ _id: id });
    },
    async updateClient(id, updates) {
        await getDB().collection('clients').updateOne({ _id: id }, { $set: updates });
        return await getDB().collection('clients').findOne({ _id: id });
    },
    // Carte de fidélité : ajoute un événement seulement si la carte n'a pas
    // changé entre-temps (évite d'offrir deux fois la même récompense).
    async addClientLoyaltyEvent(id, event, expectedVersion = 0) {
        const versionMatch = expectedVersion ? expectedVersion : { $in: [null, 0] };
        const r = await getDB().collection('clients').updateOne(
            { _id: id, loyaltyVersion: versionMatch },
            { $push: { loyaltyEvents: event }, $set: { loyaltyVersion: (expectedVersion || 0) + 1 } },
        );
        return r.modifiedCount === 1;
    },
    // Parrainage : un seul tampon par ami, même si deux appels arrivent en même temps.
    // La version avance aussi : une récompense offerte au même moment est refusée, pas perdue.
    async addReferralStamp(sponsorId, event) {
        const r = await getDB().collection('clients').updateOne(
            { _id: sponsorId, loyaltyEvents: { $not: { $elemMatch: { type: 'referral', friendId: event.friendId } } } },
            { $push: { loyaltyEvents: event }, $inc: { loyaltyVersion: 1 } },
        );
        return r.modifiedCount === 1;
    },
    async removeReferralStamp(sponsorId, friendId) {
        const r = await getDB().collection('clients').updateOne(
            { _id: sponsorId, loyaltyEvents: { $elemMatch: { type: 'referral', friendId } } },
            { $pull: { loyaltyEvents: { type: 'referral', friendId } }, $inc: { loyaltyVersion: 1 } },
        );
        return r.modifiedCount === 1;
    },
    // ---- Apple Wallet : appareils inscrits pour recevoir les mises à jour d'une carte ----
    async upsertWalletRegistration({ deviceLibraryId, passTypeId, serial, pushToken }) {
        const _id = `${deviceLibraryId}:${passTypeId}:${serial}`;
        const r = await getDB().collection('walletRegistrations').updateOne(
            { _id },
            { $set: { deviceLibraryId, passTypeId, serial, pushToken, updatedAt: new Date().toISOString() } },
            { upsert: true },
        );
        return r.upsertedCount === 1;
    },
    async deleteWalletRegistration({ deviceLibraryId, passTypeId, serial }) {
        await getDB().collection('walletRegistrations').deleteOne({ _id: `${deviceLibraryId}:${passTypeId}:${serial}` });
    },
    async findWalletRegistrations(query = {}) {
        return await getDB().collection('walletRegistrations').find(query).toArray();
    },
    async deleteWalletRegistrationsByToken(pushTokens) {
        if (!pushTokens.length) return;
        await getDB().collection('walletRegistrations').deleteMany({ pushToken: { $in: pushTokens } });
    },
    async countClients(query = {}) {
        return await getDB().collection('clients').countDocuments(query);
    },

    // ---- Bookings ----
    async findBookings(query = {}) {
        return await getDB().collection('bookings').find(query).sort({ date: -1, time: -1 }).toArray();
    },
    async findBookingById(id) {
        return await getDB().collection('bookings').findOne({ _id: id });
    },
    async createBooking(data) {
        const booking = { _id: genId(), ...data, createdAt: new Date().toISOString() };
        await getDB().collection('bookings').insertOne(booking);
        return booking;
    },
    async updateBooking(id, updates) {
        await getDB().collection('bookings').updateOne({ _id: id }, { $set: updates });
        return await getDB().collection('bookings').findOne({ _id: id });
    },
    async countBookings(query = {}) {
        return await getDB().collection('bookings').countDocuments(query);
    },

    // ---- Salon Logs ----
    async addSalonLog(salonId, action, details = {}) {
        const log = { salonId, action, details, timestamp: new Date().toISOString() };
        await getDB().collection('salonLogs').insertOne(log);
    },
    async getSalonLogs(salonId, limit = 50) {
        return await getDB().collection('salonLogs').find({ salonId }).sort({ timestamp: -1 }).limit(limit).toArray();
    },

    // ---- Blocks (indisponibilités) ----
    async findBlocks(query = {}) {
        return await getDB().collection('blocks').find(query).sort({ date: 1, startTime: 1 }).toArray();
    },
    async createBlock(data) {
        const block = { _id: genId(), ...data, createdAt: new Date().toISOString() };
        await getDB().collection('blocks').insertOne(block);
        return block;
    },
    async deleteBlock(id) {
        await getDB().collection('blocks').deleteOne({ _id: id });
    },

    // ---- Counts ----
    async countSalons() { return await getDB().collection('salons').countDocuments(); },
    async countOwners() { return await getDB().collection('owners').countDocuments(); },
    async countEmployees(query = {}) { return await getDB().collection('employees').countDocuments(query); },
    async countAllBookings() { return await getDB().collection('bookings').countDocuments(); },
    async countAllClients() { return await getDB().collection('clients').countDocuments(); },

    // ---- Push tokens (FCM) ----
    // One document per (owner, token) pair. A user may have several devices.
    async savePushToken(ownerId, token, platform) {
        if (!ownerId || !token) return null;
        await getDB().collection('pushTokens').updateOne(
            { token },
            { $set: { owner: ownerId, token, platform: platform || 'unknown', updatedAt: new Date().toISOString() },
              $setOnInsert: { createdAt: new Date().toISOString() } },
            { upsert: true },
        );
        return await getDB().collection('pushTokens').findOne({ token });
    },
    async removePushToken(token) {
        if (!token) return;
        await getDB().collection('pushTokens').deleteOne({ token });
    },
    async findPushTokensByOwners(ownerIds) {
        if (!ownerIds || !ownerIds.length) return [];
        return await getDB().collection('pushTokens').find({ owner: { $in: ownerIds } }).toArray();
    },
    async findPushTokensBySalon(salonId) {
        // Salon → owners + employees → tokens. Notify everyone who can act on the salon.
        // Query with both ObjectId and string forms to handle type-mismatch edge cases.
        const salonObjId = typeof salonId === 'string' ? (() => { try { return new ObjectId(salonId); } catch { return null; } })() : salonId;
        const salonQuery = salonObjId ? { $in: [salonId, salonObjId] } : salonId;
        const [owners, employees] = await Promise.all([
            getDB().collection('owners').find({ salon: salonQuery }).project({ _id: 1 }).toArray(),
            getDB().collection('employees').find({ salon: salonQuery }).project({ _id: 1 }).toArray(),
        ]);
        const ids = [...owners.map(o => o._id), ...employees.map(e => e._id)];
        console.log(`🔍 findPushTokensBySalon(${salonId}): ${owners.length} owners, ${employees.length} employees → ${ids.length} ids`);
        if (!ids.length) return [];
        // Query with both ObjectId and string forms for owner field too.
        const idStrings = ids.map(id => String(id));
        const tokens = await getDB().collection('pushTokens').find({
            $or: [{ owner: { $in: ids } }, { owner: { $in: idStrings } }]
        }).toArray();
        console.log(`🔍 Push tokens trouvés: ${tokens.length}`);
        return tokens;
    },
    async removePushTokensByValues(tokens) {
        if (!tokens || !tokens.length) return;
        await getDB().collection('pushTokens').deleteMany({ token: { $in: tokens } });
    },
};

module.exports = db;
