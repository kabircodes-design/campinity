import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import { Camera, Check, X } from 'lucide-react'
import AuthLayout from '../components/AuthLayout.jsx'
import Button from '../components/Button.jsx'
import Input from '../components/Input.jsx'
import Icon from '../../components/Icon.jsx'
import AuthNotice from '../components/AuthNotice.jsx'
import CollegeSearch from '../../components/CollegeSearch.jsx'
import { auth } from '../../firebase/firebase.js'
import { saveUserProfile } from '../utils/userProfile.js'
import { uploadProfileImage } from '../utils/storage.js'
import { reserveUsername } from '../../firebase/usernameService.js'
import { useUsernameAvailability } from '../../hooks/useUsernameAvailability.js'
import { markJustOnboarded } from '../../onboarding/campusIntroFlag.js'
import { DIVISION_FORMAT_HINT, normalizeDivision, normalizeRollNumber } from '../../utils/profileValidation.js'

const years = ['FYJC', 'SYJC', 'FY', 'SY', 'TY', 'Final Year']

const fieldLabelClass = 'au-label'
const fieldInputClass = 'au-input'

function TagInput({ label, values, onAdd, onRemove, placeholder }) {
  const [input, setInput] = useState('')

  const handleKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault()
      const clean = input.trim()
      if (clean && !values.includes(clean)) onAdd(clean)
      setInput('')
    }
  }

  return (
    <div>
      <label className={fieldLabelClass}>{label}</label>
      <input
        type="text"
        value={input}
        onChange={(event) => setInput(event.target.value)}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        className={fieldInputClass}
      />
      {values.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-2">
          {values.map((value) => (
            <span
              key={value}
              className="au-tag"
            >
              {value}
              <button
                type="button"
                onClick={() => onRemove(value)}
                aria-label={`Remove ${value}`}
                className="w-5 h-5 rounded-full flex items-center justify-center hover:bg-[color:var(--au-line-strong)] transition-colors duration-200"
              >
                <X className="w-3 h-3" strokeWidth={2.4} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export default function CreateProfilePage() {
  const navigate = useNavigate()
  const fileInputRef = useRef(null)

  const [photoFile, setPhotoFile] = useState(null)
  const [photoPreview, setPhotoPreview] = useState('')
  const [fullName, setFullName] = useState('')
  const [username, setUsername] = useState('')
  const [selectedCollege, setSelectedCollege] = useState(null)
  const [course, setCourse] = useState('')
  const [year, setYear] = useState(years[0])
  const [division, setDivision] = useState('')
  const [rollNumber, setRollNumber] = useState('')
  const [bio, setBio] = useState('')
  const [interests, setInterests] = useState([])

  const [errors, setErrors] = useState({})
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [justSaved, setJustSaved] = useState(false)

  // A brand-new profile has no existing username yet, so there is
  // nothing to compare against or release — pass '' as currentUsername.
  const usernameCheck = useUsernameAvailability(username, '')

  const handlePhotoChange = (event) => {
    const file = event.target.files?.[0]
    if (!file) return
    setPhotoFile(file)
    setPhotoPreview(URL.createObjectURL(file))
  }

  const handleRemovePhoto = () => {
    setPhotoFile(null)
    setPhotoPreview('')
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const validate = () => {
    const next = {}
    if (!fullName.trim()) next.fullName = 'Full name is required'
    if (!username.trim()) {
      next.username = 'Username is required'
    } else if (usernameCheck.status === 'invalid') {
      next.username = usernameCheck.message
    } else if (usernameCheck.status === 'taken') {
      next.username = 'Username already taken'
    } else if (usernameCheck.status === 'checking') {
      next.username = 'Still checking username — please wait'
    } else if (usernameCheck.status === 'error') {
      next.username = 'Network error — try again'
    }
    if (!selectedCollege) next.college = 'Please select your college from the list'
    const { error: divisionError } = normalizeDivision(division)
    if (divisionError) next.division = divisionError
    setErrors(next)
    return Object.keys(next).length === 0
  }

  // Auto-corrects safe casing issues (s-3 -> S-3, a -> A) the moment the
  // user leaves the field — per the brief's "normalize automatically"
  // choice for a casing-only difference — without waiting for submit.
  // A structurally invalid value (S3, S 3) is left as typed; validate()
  // shows the real error on submit rather than guessing at intent.
  const handleDivisionBlur = () => {
    const { value, error } = normalizeDivision(division)
    if (!error) setDivision(value)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!validate() || isSubmitting || !auth.currentUser) return

    setIsSubmitting(true)
    setSubmitError('')

    try {
      const uid = auth.currentUser.uid

      const reservedUsername = await reserveUsername({
        uid,
        newUsername: username,
        oldUsername: ''
      })

      // ROOT CAUSE FIX (part of the profile-photo consistency pass):
      // this used to write the uploaded photo to a `photoURL` field,
      // while every other surface in the app resolves the real photo
      // from `avatar` (getProfileIdentityImage's priority: avatarMode
      // -> campusAvatarUrl, else avatar, else campusAvatarUrl). A
      // brand-new user's very first photo landed in a field nothing
      // else treated as primary — mapProfileDoc's own `data.avatar ??
      // data.photoURL` fallback happened to still surface it almost
      // everywhere, but not universally, and not as the one
      // authoritative field. Writing `avatar` directly here closes that
      // gap for every NEW signup going forward; existing users who only
      // have `photoURL` set keep resolving correctly via that same
      // fallback (unchanged, nothing migrated).
      let avatarUrl = ''
      if (photoFile) {
        avatarUrl = await uploadProfileImage(uid, photoFile)
      }

      await saveUserProfile(uid, {
        uid,
        fullName: fullName.trim(),
        username: reservedUsername,
        // Real collegeId (the same Firestore colleges/{id} reference
        // Edit Profile's CollegeSearch already writes) plus a
        // denormalized name string, replacing the old free-text
        // `college` input that never matched a real college record and
        // never set collegeId at all — see CollegeSearch.jsx/
        // searchService.js for what that gap broke (course-mate
        // discovery, "search a college name -> find its students").
        collegeId: selectedCollege.id,
        college: selectedCollege.name,
        course: course.trim(),
        year,
        division: normalizeDivision(division).value,
        rollNumber: normalizeRollNumber(rollNumber),
        bio: bio.trim(),
        interests,
        avatar: avatarUrl,
        role: 'student',
        profileCompleted: true
      })

      // Brief, satisfying success moment on the button itself before
      // handing off to the full-screen welcome intro — markJustOnboarded()
      // is what makes HomePage.jsx show that intro exactly once, right
      // after this specific transition (see campusIntroFlag.js).
      setJustSaved(true)
      markJustOnboarded()
      window.setTimeout(() => navigate('/home'), 350)
      return
    } catch (err) {
      if (err?.code === 'username-taken') {
        setErrors((prev) => ({ ...prev, username: 'Username already taken' }))
      } else if (err?.code === 'invalid-username') {
        setErrors((prev) => ({ ...prev, username: err.message }))
      } else {
        setSubmitError(err?.message || 'Could not save your profile. Please try again.')
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <AuthLayout
      eyebrow="Make your campus profile"
      title="Let's build your profile"
      subtitle="Tell your campus a little about you."
      maxWidthClass="max-w-[440px] xl:max-w-[520px]"
      brandHeading={
        <>
          <span className="au-sheen">One last step.</span>
          <br />
          <span className="au-accent-text">Then you're in.</span>
        </>
      }
      brandBody="Add a few details so your campus can find and recognize you."
    >
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="flex flex-col items-center pb-1">
          <div className="relative group">
            <label
              htmlFor="create-profile-photo"
              className="relative block w-24 h-24 rounded-full cursor-pointer overflow-hidden bg-[color:var(--au-tile-bg)] ring-1 ring-[color:var(--au-line-strong)] ring-offset-4 ring-offset-[color:var(--au-panel-solid)] shadow-[0_18px_40px_-22px_rgba(37,99,235,0.55)] focus-within:ring-2 focus-within:ring-[color:var(--au-focus)]"
            >
              {photoPreview ? (
                <img
                  src={photoPreview}
                  alt="Profile preview"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center">
                  <Camera className="w-7 h-7 text-[color:var(--au-tile-fg)] opacity-60" strokeWidth={1.5} />
                </div>
              )}
              <div className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity duration-200">
                <span className="text-white text-[11px] font-semibold">{photoPreview ? 'Change photo' : 'Add photo'}</span>
              </div>
            </label>

            <span className="pointer-events-none absolute -bottom-1 -right-1 w-8 h-8 rounded-full bg-[color:var(--au-primary-bg)] text-[color:var(--au-primary-fg)] flex items-center justify-center border-[3px] border-[color:var(--au-panel-solid)]">
              <Camera className="w-3.5 h-3.5" strokeWidth={1.9} />
            </span>

            {photoPreview && (
              <button
                type="button"
                onClick={handleRemovePhoto}
                aria-label="Remove photo"
                className="absolute -top-1 -right-1 w-7 h-7 rounded-full bg-[color:var(--au-panel-solid)] border border-[color:var(--au-line-strong)] flex items-center justify-center au-faint hover:text-[color:var(--au-error-fg)] transition-colors duration-200"
              >
                <X className="w-3 h-3" strokeWidth={2.2} />
              </button>
            )}

            <input
              id="create-profile-photo"
              ref={fileInputRef}
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={handlePhotoChange}
            />
          </div>
          <p className="mt-3 text-[12.5px] au-faint">
            {photoPreview ? 'Looking good' : 'Add a profile photo'}
          </p>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Input
            id="fullName"
            label="Full name"
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            error={errors.fullName}
            disabled={isSubmitting}
          />

          <div>
            <label htmlFor="username" className={fieldLabelClass}>
              Username
            </label>
            <input
              id="username"
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              disabled={isSubmitting}
              placeholder="yourname"
              aria-invalid={!!errors.username}
              className={`au-input ${errors.username ? 'au-input--error' : ''}`}
            />
            {errors.username && <p role="alert" className="au-field-error">{errors.username}</p>}
            {!errors.username && usernameCheck.message && (
              <p
                className={`mt-1.5 text-[12.5px] ${
                  usernameCheck.status === 'available' ? 'text-[color:var(--au-success-fg)]' : 'au-faint'
                }`}
              >
                {usernameCheck.message}
              </p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {/* Reuses the exact same college selector Edit Profile uses —
              real Firestore colleges/{id} search-and-select, not a
              second free-text implementation. See CollegeSearch.jsx. */}
          <div className="au-college">
            <CollegeSearch id="college" label="College" value={selectedCollege} onChange={setSelectedCollege} error={errors.college} disabled={isSubmitting} />
          </div>
          <Input id="course" label="Course" value={course} onChange={(event) => setCourse(event.target.value)} disabled={isSubmitting} />
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div>
            <label htmlFor="year" className={fieldLabelClass}>
              Year
            </label>
            <select
              id="year"
              value={year}
              onChange={(event) => setYear(event.target.value)}
              disabled={isSubmitting}
              className={fieldInputClass}
            >
              {years.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <Input
            id="division"
            label="Division"
            value={division}
            onChange={(event) => setDivision(event.target.value)}
            onBlur={handleDivisionBlur}
            error={errors.division}
            hint={DIVISION_FORMAT_HINT}
            disabled={isSubmitting}
            placeholder="A or S-3"
          />
        </div>

        <Input
          id="rollNumber"
          label="Roll Number (optional)"
          value={rollNumber}
          onChange={(event) => setRollNumber(event.target.value)}
          disabled={isSubmitting}
        />

        <div>
          <label htmlFor="bio" className={fieldLabelClass}>
            Bio
          </label>
          <textarea
            id="bio"
            rows={2}
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            disabled={isSubmitting}
            className={`${fieldInputClass} resize-none`}
          />
        </div>

        <TagInput
          label="Interests"
          values={interests}
          placeholder="Type an interest, press Enter"
          onAdd={(value) => setInterests((prev) => [...prev, value])}
          onRemove={(value) => setInterests((prev) => prev.filter((item) => item !== value))}
        />

        {submitError && (
          <AuthNotice tone="error">{submitError}</AuthNotice>
        )}

        {justSaved && (
          <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
            <AuthNotice tone="success">You're in. Welcome to Campinity.</AuthNotice>
          </motion.div>
        )}

        <Button
          type="submit"
          disabled={isSubmitting || justSaved || usernameCheck.status === 'checking'}
          loading={isSubmitting}
          icon={justSaved ? <Check className="w-4 h-4" strokeWidth={2.6} /> : null}
        >
          {justSaved ? (
            'Welcome!'
          ) : isSubmitting ? (
            'Joining…'
          ) : (
            <span className="inline-flex items-center gap-1.5">
              Join Campinity
              <Icon name="arrow" className="w-4 h-4" strokeWidth={2} />
            </span>
          )}
        </Button>
      </form>
    </AuthLayout>
  )
}
