'use client';

import { useState, useEffect, useCallback, useRef } from 'react';

export const STORAGE_ERROR_EVENT = 'local-storage-error';

export function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((prev: T) => T)) => void] {
  // State to store our value
  const [storedValue, setStoredValue] = useState<T>(initialValue);
  const [isInitialized, setIsInitialized] = useState(false);

  // Use ref to always have access to the latest value in callbacks
  const storedValueRef = useRef<T>(storedValue);

  // Keep ref in sync with state
  useEffect(() => {
    storedValueRef.current = storedValue;
  }, [storedValue]);

  // Initialize from localStorage
  useEffect(() => {
    if (typeof window === 'undefined') return;

    try {
      const item = window.localStorage.getItem(key);
      if (item) {
        const parsed = JSON.parse(item);
        setStoredValue(parsed);
        storedValueRef.current = parsed;
      }
    } catch (error) {
      console.error(`Error reading localStorage key "${key}":`, error);
    }
    setIsInitialized(true);
  }, [key]);

  // Listen for storage events (updates from other tabs/windows and same tab)
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleStorageChange = (e: Event) => {
      let eventKey: string | null;
      let newValue: string | null;
      
      if (e instanceof StorageEvent) {
        // Cross-tab storage event
        eventKey = e.key;
        newValue = e.newValue;
      } else if (e instanceof CustomEvent) {
        // Same-tab custom event
        eventKey = e.detail?.key;
        newValue = e.detail?.newValue;
      } else {
        return;
      }
      
      if (eventKey === key) {
        try {
          if (newValue === null) {
            // Item was removed, reset to initial value
            setStoredValue(initialValue);
          } else {
            setStoredValue(JSON.parse(newValue));
          }
        } catch (error) {
          console.error(`Error parsing storage event for key "${key}":`, error);
        }
      }
    };

    // Listen to both native storage events (cross-tab) and custom events (same-tab)
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('local-storage-change', handleStorageChange);
    
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('local-storage-change', handleStorageChange);
    };
  }, [key, initialValue]);

  // Return a wrapped version of useState's setter function that persists to localStorage
  const setValue = useCallback(
    (value: T | ((prev: T) => T)) => {
      let valueToStoreForError: T | undefined;
      try {
        // Use ref to get the latest value for functional updates
        const valueToStore = value instanceof Function ? value(storedValueRef.current) : value;
        valueToStoreForError = valueToStore;

        // Update both state and ref
        setStoredValue(valueToStore);
        storedValueRef.current = valueToStore;

        if (typeof window !== 'undefined') {
          window.localStorage.setItem(key, JSON.stringify(valueToStore));
          // Dispatch a custom event for same-tab updates to trigger other hook instances
          const event = new CustomEvent('local-storage-change', {
            detail: { key, newValue: JSON.stringify(valueToStore) }
          });
          window.dispatchEvent(event);
        }
      } catch (error) {
        console.error(`Error setting localStorage key "${key}":`, error);
        // The change is visible on screen but was NOT saved. Tell the user so
        // they can export a backup before closing the page.
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent(STORAGE_ERROR_EVENT, {
              detail: {
                key,
                message: error instanceof Error ? error.message : String(error),
                value: JSON.stringify(valueToStoreForError),
              },
            })
          );
        }
      }
    },
    [key]
  );

  return [storedValue, setValue];
}
