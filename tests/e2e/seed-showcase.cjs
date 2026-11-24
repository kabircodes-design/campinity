// Demo content for Play Store screenshots — LOCAL emulator project only
// (demo-campinity-e2e). Fictional students and posts; refuses to run against
// anything that isn't a demo project. Run after tests/e2e/seed.cjs.
process.env.FIRESTORE_EMULATOR_HOST = '127.0.0.1:8189'
process.env.FIREBASE_AUTH_EMULATOR_HOST = '127.0.0.1:9199'
const PROJECT = 'demo-campinity-e2e'
const path = require('path')
const admin = require(path.resolve(__dirname, '../../functions/functions/node_modules/firebase-admin'))
if (!PROJECT.startsWith('demo-')) throw new Error('refusing: not a demo project')
admin.initializeApp({ projectId: PROJECT })
const db = admin.firestore()
const { Timestamp } = admin.firestore
const COLLEGE = 'thakur-college-science-commerce'
const COLLEGE_NAME = 'Thakur College of Science and Commerce'
const ago = (min) => Timestamp.fromMillis(Date.now() - min * 60 * 1000)

const people = [
  { uid: 'priya', name: 'Priya Nair', username: 'priya.codes', course: 'Computer science', year: 'TY', bio: 'Hackathons, chai and late-night debugging.' },
  { uid: 'rohan', name: 'Rohan Kulkarni', username: 'rohan_k', course: 'Mechanical engineering', year: 'SY', bio: 'Robotics club · F1 nerd' },
  { uid: 'aarav', name: 'Aarav Shah', username: 'aarav.s', course: 'Economics', year: 'FY', bio: 'Debate society. Coffee over everything.' },
  { uid: 'meera', name: 'Meera Iyer', username: 'meera_i', course: 'Biotechnology', year: 'TY', bio: 'Lab by day, photography by night.' }
]

;(async () => {
  for (const p of people) {
    await admin.auth().createUser({ uid: p.uid, email: `${p.uid}@e2e.test`, password: 'e2e-password-1', emailVerified: true, displayName: p.name }).catch(() => {})
    await db.doc(`users/${p.uid}`).set({
      uid: p.uid, fullName: p.name, displayName: p.name, displayNameLower: p.name.toLowerCase(), username: p.username, usernameReserved: true,
      bio: p.bio, collegeId: COLLEGE, college: COLLEGE_NAME, course: p.course, year: p.year,
      verifiedCampus: true, profileCompleted: true, role: 'student', createdAt: ago(60 * 24 * 30)
    })
    await db.doc(`usernames/${p.username}`).set({ uid: p.uid, createdAt: Timestamp.now() })
  }
  // Alice: a fuller profile for the profile screenshot.
  await db.doc('users/alice').set({ bio: 'Robotics club lead · building a line-following bot for TechFest', followersCount: 4, followingCount: 3 }, { merge: true })
  for (const f of ['priya', 'rohan', 'aarav', 'meera']) await db.doc(`follows/${f}_alice`).set({ followerId: f, followingId: 'alice', createdAt: ago(600) })
  for (const f of ['priya', 'rohan', 'meera']) await db.doc(`follows/alice_${f}`).set({ followerId: 'alice', followingId: f, createdAt: ago(600) })

  const post = (id, uid, text, min, extra = {}) => {
    const p = people.find((x) => x.uid === uid) || { name: 'Alice Mehta', username: 'alice_m' }
    return db.doc(`posts/${id}`).set({ userId: uid, displayName: p.name, username: p.username, text, category: 'general', visibility: 'public', likesCount: 0, commentsCount: 0, likedBy: [], mentions: [], collegeId: COLLEGE, createdAt: ago(min), ...extra })
  }
  await post('show-1', 'priya', 'Our team made it to the finals of the inter-college hackathon 🚀 48 hours, 3 pizzas and one very stubborn bug. Huge thanks to everyone who tested our app!', 35, { likedBy: ['rohan', 'aarav', 'meera', 'alice'], likesCount: 4, commentsCount: 2 })
  await post('show-2', 'rohan', 'Robotics club is recruiting first-years for the TechFest build. No experience needed — just curiosity. Workshop this Thursday, 4 pm, Lab 2.', 90, { likedBy: ['alice', 'priya'], likesCount: 2, commentsCount: 1 })
  await post('show-3', 'meera', 'Golden hour from the library terrace today. Exams can wait five minutes 📸', 180, { likedBy: ['priya', 'aarav'], likesCount: 2 })
  await post('show-4', 'aarav', 'Anyone have notes from Monday’s macroeconomics lecture? Happy to swap for my microeconomics summary sheets.', 300, { likesCount: 1, likedBy: ['meera'] })
  await db.doc('posts/show-1/comments/c1').set({ userId: 'rohan', displayName: 'Rohan Kulkarni', username: 'rohan_k', avatar: '', text: 'Congrats! Saw the demo, it was super smooth 🔥', mentions: [], parentCommentId: null, replyCount: 0, likedBy: [], likesCount: 0, pinned: false, edited: false, createdAt: ago(30) })
  await db.doc('posts/show-1/comments/c2').set({ userId: 'alice', displayName: 'Alice Mehta', username: 'alice_m', avatar: '', text: 'So proud of you all!', mentions: [], parentCommentId: null, replyCount: 0, likedBy: [], likesCount: 0, pinned: false, edited: false, createdAt: ago(25) })

  // Community
  await db.doc('communities/robotics').set({
    name: 'Robotics Club', handle: 'robotics', description: 'We build robots, break robots and build them again. Weekly workshops, TechFest team and a lot of solder.',
    type: 'club', privacy: 'public', collegeId: COLLEGE, ownerId: 'alice', admins: ['rohan'], moderators: [], membersCount: 5, tags: ['robotics', 'engineering', 'techfest'],
    coverImage: '', icon: '', createdBy: 'alice', createdAt: ago(60 * 24 * 60)
  })
  for (const u of ['alice', 'rohan', 'priya', 'meera', 'aarav']) {
    await db.doc(`communityMembers/robotics_${u}`).set({ uid: u, communityId: 'robotics', role: u === 'alice' ? 'owner' : u === 'rohan' ? 'admin' : 'member', joinedAt: ago(60 * 24 * 10) })
  }
  await db.doc('communities/debate').set({
    name: 'Debate Society', handle: 'debate', description: 'Weekly motions, inter-college tournaments and the occasional heated argument about pineapple on pizza.',
    type: 'club', privacy: 'public', collegeId: COLLEGE, ownerId: 'aarav', admins: [], moderators: [], membersCount: 3, tags: ['debate', 'public speaking'],
    coverImage: '', icon: '', createdBy: 'aarav', createdAt: ago(60 * 24 * 40)
  })
  for (const u of ['aarav', 'meera', 'priya']) await db.doc(`communityMembers/debate_${u}`).set({ uid: u, communityId: 'debate', role: u === 'aarav' ? 'owner' : 'member', joinedAt: ago(60 * 24 * 9) })

  // A conversation with Priya
  await db.doc('chats/alice_priya').set({ type: 'direct', participants: ['alice', 'priya'], status: 'accepted', requestedBy: 'priya', createdAt: ago(200), lastMessage: 'See you at the library at 5!', lastMessageAt: ago(3), lastSenderId: 'priya', deletedFor: [], readBy: ['priya'], unreadCount: { alice: 1 } })
  const msgs = [
    ['priya', 'Hey! Are you coming to the hackathon prep session today?', 40],
    ['alice', 'Yes! I’ll bring the sensor kit from the robotics lab', 38],
    ['priya', 'Perfect 🙌 Can you also share the slides from last week?', 30],
    ['alice', 'Sending them tonight. Library or canteen?', 6],
    ['priya', 'See you at the library at 5!', 3]
  ]
  for (const [i, [from, text, min]] of msgs.entries()) {
    await db.doc(`chats/alice_priya/messages/m${i}`).set({ senderId: from, text, type: 'text', read: from === 'alice', edited: false, editedAt: null, deletedFor: [], reactions: {}, createdAt: ago(min) })
  }
  console.log('showcase seeded: 4 students, 4 posts, 2 communities, 1 conversation')
  process.exit(0)
})().catch((e) => { console.error('SEED ERROR', e.message); process.exit(1) })
