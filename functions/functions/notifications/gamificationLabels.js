/**
 * Server copy of the badge names, level titles and streak milestones in
 * src/gamification/config.js, used for badge / level-up / streak
 * notification text. tests/notifications-catalog.test.jsx fails if the
 * two drift apart; regenerate by copying the values across.
 */
const BADGE_LABELS = {
  "early_bird": {
    "label": "Early Bird",
    "emoji": "🐦"
  },
  "campus_legend": {
    "label": "Campus Legend",
    "emoji": "🏛️"
  },
  "academic_genius": {
    "label": "Academic Genius",
    "emoji": "🎓"
  },
  "knowledge_king": {
    "label": "Knowledge King",
    "emoji": "📚"
  },
  "conversation_starter": {
    "label": "Conversation Starter",
    "emoji": "💬"
  },
  "campus_helper": {
    "label": "Campus Helper",
    "emoji": "🤝"
  },
  "event_lover": {
    "label": "Event Lover",
    "emoji": "🎉"
  },
  "helpful_student": {
    "label": "Helpful Student",
    "emoji": "🫶"
  },
  "most_loved": {
    "label": "Most Loved",
    "emoji": "❤️"
  },
  "top_writer": {
    "label": "Top Writer",
    "emoji": "✍️"
  },
  "notes_contributor": {
    "label": "Notes Contributor",
    "emoji": "📝"
  },
  "knowledge_sharer": {
    "label": "Knowledge Sharer",
    "emoji": "🧠"
  },
  "community_builder": {
    "label": "Community Builder",
    "emoji": "🌐"
  },
  "lostfound_hero": {
    "label": "Lost & Found Hero",
    "emoji": "🔎"
  },
  "story_master": {
    "label": "Story Master",
    "emoji": "📸"
  },
  "streak_master": {
    "label": "Streak Master",
    "emoji": "🔥"
  },
  "rising_star": {
    "label": "Rising Star",
    "emoji": "🌠"
  },
  "verified_campus": {
    "label": "Verified Campus",
    "emoji": "✅"
  },
  "club_founder": {
    "label": "Club Founder",
    "emoji": "🏗️"
  },
  "event_organizer": {
    "label": "Event Organizer",
    "emoji": "📅"
  },
  "hackathon_winner": {
    "label": "Hackathon Winner",
    "emoji": "💻"
  },
  "placement_champion": {
    "label": "Placement Champion",
    "emoji": "🎯"
  },
  "week_streak": {
    "label": "7-Day Streak",
    "emoji": "🔥"
  },
  "legend_streak": {
    "label": "Legend Streak",
    "emoji": "🔥"
  },
  "weekly_champion": {
    "label": "Weekly Champion",
    "emoji": "🏅"
  }
}

const LEVEL_TIERS = [
  {
    "level": 1,
    "title": "Fresher",
    "emoji": "🌱"
  },
  {
    "level": 5,
    "title": "Explorer",
    "emoji": "🧭"
  },
  {
    "level": 10,
    "title": "Contributor",
    "emoji": "✍️"
  },
  {
    "level": 20,
    "title": "Influencer",
    "emoji": "⭐"
  },
  {
    "level": 35,
    "title": "Campus Star",
    "emoji": "🌟"
  },
  {
    "level": 50,
    "title": "Legend",
    "emoji": "👑"
  },
  {
    "level": 75,
    "title": "Icon",
    "emoji": "💎"
  },
  {
    "level": 100,
    "title": "Hall of Fame",
    "emoji": "🏆"
  }
]

const STREAK_MILESTONES = [3,7,15,30,100]

function levelTitleFor(level) {
  let title = LEVEL_TIERS[0].title
  for (const t of LEVEL_TIERS) if (level >= t.level) title = t.title
  return title
}

module.exports = { BADGE_LABELS, LEVEL_TIERS, STREAK_MILESTONES, levelTitleFor }
