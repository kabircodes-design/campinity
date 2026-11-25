import { useCallback, useEffect, useState } from 'react'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { db } from '../firebase/firebase.js'
import { saveItem, unsaveItem } from '../saved/savedService.js'

/**
 * The signed-in user's saved listings (their own private savedItems), as a
 * Set of product ids plus a toggle. One live subscription for the page.
 */
export function useSavedProducts(uid) {
  const [savedIds, setSavedIds] = useState(() => new Set())
  useEffect(() => {
    if (!uid) return undefined
    const q = query(collection(db, 'savedItems', uid, 'items'), where('entityType', '==', 'product'))
    return onSnapshot(q, (snap) => setSavedIds(new Set(snap.docs.map((d) => d.data().entityId))), () => {})
  }, [uid])

  const toggleSave = useCallback(
    async (product) => {
      if (!uid || !product) return
      const isSaved = savedIds.has(product.id)
      setSavedIds((prev) => {
        const next = new Set(prev)
        if (isSaved) next.delete(product.id)
        else next.add(product.id)
        return next
      })
      try {
        if (isSaved) await unsaveItem(uid, 'product', product.id)
        else await saveItem(uid, 'product', product.id, { name: product.name, price: product.price, imageUrl: product.imageUrl })
      } catch {
        setSavedIds((prev) => {
          const next = new Set(prev)
          if (isSaved) next.add(product.id)
          else next.delete(product.id)
          return next
        })
      }
    },
    [uid, savedIds]
  )

  return { savedIds, toggleSave }
}
