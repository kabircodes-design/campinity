// Story viewer interactions: like/unlike, quick emoji reactions, private
// replies through the existing 1:1 chat (with story context), and the
// owner's activity sheet (viewers, likes, reactions). Services are mocked —
// the security of each write is covered by the emulator rules tests
// (tests/rules/story-interactions.emulator.test.mjs).
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.setConfig({ testTimeout: 30000 })

const SRC = vi.hoisted(() => process.env.SRC_DIR)
const s = vi.hoisted(() => ({ me: 'bob', calls: [], liked: false, reaction: null, activity: null, fail: {} }))

vi.mock(`${SRC}/firebase/firebase.js`, () => ({ auth: { get currentUser() { return { uid: s.me } } }, db: {}, storage: {}, default: {} }))
vi.mock(`${SRC}/firebase/postService.js`, () => ({ getAvatarColor: () => 'bg-blue-500', getInitials: (n) => (n || '?').slice(0, 2).toUpperCase() }))
vi.mock(`${SRC}/firebase/storyService.js`, () => ({
  STORY_REACTIONS: ['❤️', '😂', '🔥', '😍', '👏'],
  addStoryComment: async () => {},
  deleteStory: async () => {},
  deleteStoryComment: async () => {},
  subscribeToStoryComments: (_id, cb) => { cb([]); return () => {} },
  recordStoryView: async (...a) => { s.calls.push(['view', ...a]) },
  hasLikedStory: () => (s.likedGate ? s.likedGate.then(() => s.liked) : Promise.resolve(s.liked)),
  getStoryLikeCount: async () => 3,
  likeStory: async (...a) => { s.calls.push(['like', ...a]); if (s.fail.like) throw new Error('nope') },
  unlikeStory: async (...a) => { s.calls.push(['unlike', ...a]) },
  getMyStoryReaction: async () => s.reaction,
  setStoryReaction: async (arg) => { s.calls.push(['react', arg]); if (s.fail.react) throw Object.assign(new Error('denied'), { code: 'permission-denied' }) },
  clearStoryReaction: async (...a) => { s.calls.push(['unreact', ...a]) },
  getStoryActivity: async (...a) => {
    s.calls.push(['activity', ...a])
    if (s.fail.activity) { s.fail.activity = false; throw new Error('offline') }
    return s.activity
  }
}))
vi.mock(`${SRC}/firebase/notificationService.js`, () => ({ createStoryCommentNotification: async () => {}, createStoryLikeNotification: async () => {} }))
vi.mock(`${SRC}/firebase/chatService.js`, () => ({
  getOrCreateChat: async (a, b) => { s.calls.push(['chat', a, b]); return { chatId: `${a}_${b}` } },
  sendMessage: async (...a) => { s.calls.push(['send', ...a]); if (s.fail.send) throw s.fail.send }
}))
vi.mock(`${SRC}/context/AuthContext.jsx`, () => ({ useAuth: () => ({ profile: { displayName: 'Bob', username: 'bob' } }) }))
vi.mock(`${SRC}/sharing/ShareBottomSheet.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/components/Avatar.jsx`, () => ({ default: () => <span data-testid="avatar" /> }))
vi.mock(`${SRC}/access/useMyVerification.js`, () => ({ useMyVerification: () => true }))
vi.mock(`${SRC}/access/VerificationGate.jsx`, () => ({ default: () => null }))
vi.mock(`${SRC}/theme/systemBars.js`, () => ({ useSystemBarsOverride: () => {} }))
vi.mock(`${SRC}/navigation/overlayBackStack.js`, () => ({ useBackToClose: () => {} }))
vi.mock(`${SRC}/media/privateMedia.jsx`, () => ({ PrivateMedia: () => null, usePrivateMediaUrl: () => ({ url: 'https://media.test/x.png', failed: false }) }))

const { MemoryRouter } = await import('react-router-dom')
const { useState } = await import('react')
const { default: StoryViewer } = await import(`${SRC}/components/StoryViewer.jsx`)

const story = { id: 'st1', userId: 'alice', mediaType: 'image', storagePath: 'stories/alice/st1/a.png', mediaUrl: 'stories/alice/st1/a.png' }
const groups = [{ id: 'alice', userId: 'alice', label: 'Alice Mehta', username: 'alice', avatar: '', stories: [story] }]
const renderViewer = () => render(<MemoryRouter><StoryViewer groups={groups} groupIndex={0} onClose={() => {}} onChangeGroup={() => {}} /></MemoryRouter>)
const replyInput = () => screen.getByRole('textbox', { name: 'Reply to Alice Mehta' })

beforeEach(() => {
  s.me = 'bob'
  s.calls = []
  s.liked = false
  s.likedGate = null
  s.reaction = null
  s.fail = {}
  s.activity = { people: [], counts: { views: 0, likes: 0, reactions: 0 } }
})
afterEach(() => cleanup())

describe('seen tracking', () => {
  test('a view is recorded once per story, even when the parent passes a new onViewed every render (no render loop)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    function Home() {
      // Same pattern as HomePage: an inline callback that updates state.
      const [seen, setSeen] = useState(new Set())
      return (
        <>
          <p data-testid="seen">{seen.size}</p>
          <StoryViewer groups={groups} groupIndex={0} onClose={() => {}} onChangeGroup={() => {}} onViewed={(id) => setSeen((prev) => new Set(prev).add(id))} />
        </>
      )
    }
    render(<MemoryRouter><Home /></MemoryRouter>)
    await waitFor(() => expect(screen.getByTestId('seen').textContent).toBe('1'))
    await act(async () => { await new Promise((r) => setTimeout(r, 300)) })
    expect(s.calls.filter((c) => c[0] === 'view')).toEqual([['view', 'st1', 'bob', 'alice']])
    expect(errors.mock.calls.some((c) => String(c[0]).includes('Maximum update depth'))).toBe(false)
    errors.mockRestore()
  })
})

describe('likes', () => {
  test('like and unlike toggle, recorded for the real owner', async () => {
    renderViewer()
    const heart = await screen.findByRole('button', { name: 'Like story' })
    expect(heart.getAttribute('aria-pressed')).toBe('false')
    await act(async () => { fireEvent.click(heart) })
    expect(s.calls).toContainEqual(['like', 'st1', 'bob', 'alice'])
    const unlike = screen.getByRole('button', { name: 'Unlike story' })
    expect(unlike.getAttribute('aria-pressed')).toBe('true')
    await act(async () => { fireEvent.click(unlike) })
    expect(s.calls).toContainEqual(['unlike', 'st1', 'bob'])
  })
  test('tapping like before the "already liked?" check returns: the slower check cannot undo the tap', async () => {
    let open
    s.likedGate = new Promise((r) => { open = r })
    renderViewer()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Like story' })) })
    expect(screen.getByRole('button', { name: 'Unlike story' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => { open() }) // the initial check now says "not liked" (it started before the tap)
    expect(screen.getByRole('button', { name: 'Unlike story' }).getAttribute('aria-pressed')).toBe('true')
    expect(s.calls.filter((c) => c[0] === 'like')).toHaveLength(1)
  })

  test('a failed like is rolled back and explained', async () => {
    s.fail.like = true
    renderViewer()
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Like story' })) })
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Couldn’t update your like. Try again.')
    expect(screen.getByRole('button', { name: 'Like story' }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('quick reactions', () => {
  test('appear when the reply field is focused, and hide while typing', async () => {
    renderViewer()
    expect(screen.queryByRole('group', { name: 'Quick reactions' })).toBeNull()
    fireEvent.focus(replyInput())
    const strip = await screen.findByRole('group', { name: 'Quick reactions' })
    expect(within(strip).getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual(['❤️', '😂', '🔥', '😍', '👏'].map((e) => `React with ${e}`))
    fireEvent.change(replyInput(), { target: { value: 'h' } })
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Quick reactions' })).toBeNull())
  })
  test('react, change and remove — one reaction per person', async () => {
    renderViewer()
    fireEvent.focus(replyInput())
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'React with 🔥' })) })
    expect(s.calls).toContainEqual(['react', { storyId: 'st1', uid: 'bob', storyOwnerUid: 'alice', emoji: '🔥', hadReaction: false }])
    expect(await screen.findByText('You reacted 🔥')).toBeTruthy()
    // The smiley button now shows the current reaction.
    expect(screen.getByRole('button', { name: 'Your reaction: 🔥. Change reaction' })).toBeTruthy()
    fireEvent.focus(replyInput())
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'React with 😂' })) })
    expect(s.calls).toContainEqual(['react', { storyId: 'st1', uid: 'bob', storyOwnerUid: 'alice', emoji: '😂', hadReaction: true }])
    fireEvent.focus(replyInput())
    const remove = await screen.findByRole('button', { name: 'Remove your 😂 reaction' })
    expect(remove.getAttribute('aria-pressed')).toBe('true')
    await act(async () => { fireEvent.click(remove) })
    expect(s.calls).toContainEqual(['unreact', 'st1', 'bob'])
  })
  test('a refused reaction is rolled back and explained', async () => {
    s.fail.react = true
    renderViewer()
    fireEvent.focus(replyInput())
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'React with 😍' })) })
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t send your reaction. Try again.')
    expect(screen.getByRole('button', { name: 'Show quick reactions' })).toBeTruthy()
  })
  test('loads my existing reaction for this story', async () => {
    s.reaction = '👏'
    renderViewer()
    expect(await screen.findByRole('button', { name: 'Your reaction: 👏. Change reaction' })).toBeTruthy()
  })
})

describe('private replies', () => {
  test('sent as a 1:1 message to the story owner, with the story attached and its context', async () => {
    renderViewer()
    fireEvent.change(replyInput(), { target: { value: '  so good!  ' } })
    await act(async () => { fireEvent.keyDown(replyInput(), { key: 'Enter' }) })
    expect(s.calls).toContainEqual(['chat', 'bob', 'alice'])
    const send = s.calls.find((c) => c[0] === 'send')
    expect(send.slice(1, 4)).toEqual(['bob_alice', 'bob', 'so good!'])
    expect(send[4]).toMatchObject({ type: 'shared_story', sharedPayload: { referenceId: 'st1', referenceType: 'story' }, context: { kind: 'storyReply', storyId: 'st1' } })
    expect(await screen.findByText('Reply sent — it’s in your messages')).toBeTruthy()
    expect(replyInput().value).toBe('')
  })
  test('messaging restrictions are explained and the text is kept', async () => {
    s.fail.send = new Error('You can only send 1 messages until this request is accepted.')
    renderViewer()
    fireEvent.change(replyInput(), { target: { value: 'hey' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send reply' })) })
    expect((await screen.findByRole('alert')).textContent).toMatch(/until this request is accepted/)
    expect(replyInput().value).toBe('hey')
    s.fail.send = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send reply' })) })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('You can’t message this person.'))
  })
})

describe('owner: story activity', () => {
  const openActivity = async () => {
    fireEvent.load(document.querySelector('img'))
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Activity' })) })
  }

  test('owners see no reply bar; viewers never load activity', async () => {
    renderViewer()
    await screen.findByRole('button', { name: 'Like story' })
    expect(screen.queryByRole('button', { name: 'Activity' })).toBeNull()
    expect(s.calls.some((c) => c[0] === 'activity')).toBe(false)
    cleanup()
    s.me = 'alice'
    renderViewer()
    expect(screen.queryByRole('textbox', { name: 'Reply to Alice Mehta' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Like story' })).toBeNull()
  })

  test('who viewed, who liked and who reacted (with which emoji) — loaded for the owner only', async () => {
    s.me = 'alice'
    s.activity = {
      counts: { views: 3, likes: 1, reactions: 2 },
      people: [
        { uid: 'bob', displayName: 'Bob Dsouza', username: 'bob_d', liked: true, emoji: '🔥', viewedAt: {} },
        { uid: 'cy', displayName: 'Cy Rao', username: 'cy', liked: false, emoji: '😂', viewedAt: {} },
        { uid: 'dan', displayName: 'Dan K', username: '', liked: false, emoji: null, viewedAt: {} }
      ]
    }
    renderViewer()
    await openActivity()
    const sheet = await screen.findByRole('dialog', { name: 'Story activity' })
    await within(sheet).findByText('Bob Dsouza')
    expect(s.calls).toContainEqual(['activity', 'st1', 'alice'])
    const stat = (label) => within(sheet).getByText(label).closest('div').querySelector('dd').textContent
    expect([stat('Views'), stat('Likes'), stat('Reactions')]).toEqual(['3', '1', '2'])
    expect(within(sheet).getAllByLabelText('Liked')).toHaveLength(1)
    expect(within(sheet).getByRole('img', { name: 'Reacted 🔥' })).toBeTruthy()
    expect(within(sheet).getByRole('img', { name: 'Reacted 😂' })).toBeTruthy()
    expect(within(sheet).getByText('Dan K')).toBeTruthy()
    expect(within(sheet).getByRole('button', { name: /Replies to your story arrive privately in Messages/ })).toBeTruthy()
  })

  test('empty and error states (with retry)', async () => {
    s.me = 'alice'
    s.fail.activity = true
    renderViewer()
    await openActivity()
    expect(await screen.findByText('Couldn’t load this story’s activity.')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Try again' })) })
    expect(await screen.findByText(/No one has viewed this story yet/)).toBeTruthy()
  })
})
