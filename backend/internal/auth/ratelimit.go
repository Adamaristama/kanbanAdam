package auth

import (
	"sync"
	"time"
)

const (
	rateLimitSweepThreshold = 1024
	rateLimitSweepInterval  = time.Minute
	rateLimitMaxEntries     = 4096
)

type rateEntry struct {
	failures int
	first    time.Time
}

// RateLimiter limits failed attempts per key within a fixed window.
type RateLimiter struct {
	mu        sync.Mutex
	max       int
	window    time.Duration
	now       func() time.Time
	entries   map[string]*rateEntry
	lastSweep time.Time
}

// NewRateLimiter creates a limiter allowing max failures per window.
func NewRateLimiter(max int, window time.Duration) *RateLimiter {
	return &RateLimiter{
		max:     max,
		window:  window,
		now:     time.Now,
		entries: make(map[string]*rateEntry),
	}
}

// Reserve atomically checks the limit and records an attempt. It returns
// false when the key already reached the limit within the window.
func (l *RateLimiter) Reserve(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	if len(l.entries) >= rateLimitSweepThreshold && (l.lastSweep.IsZero() || now.Sub(l.lastSweep) >= rateLimitSweepInterval) {
		l.lastSweep = now
		for k, e := range l.entries {
			if now.Sub(e.first) >= l.window {
				delete(l.entries, k)
			}
		}
	}
	e, ok := l.entries[key]
	if !ok || now.Sub(e.first) >= l.window {
		if !ok && len(l.entries) >= rateLimitMaxEntries {
			// Bound memory under IP rotation: drop one existing entry.
			for k := range l.entries {
				delete(l.entries, k)
				break
			}
		}
		l.entries[key] = &rateEntry{failures: 1, first: now}
		return true
	}
	if e.failures >= l.max {
		return false
	}
	e.failures++
	return true
}

// Reset clears the failure counter for the key after a successful login.
func (l *RateLimiter) Reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.entries, key)
}
