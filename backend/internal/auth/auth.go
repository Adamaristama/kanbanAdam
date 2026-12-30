package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"net/http"
	"time"

	"golang.org/x/crypto/bcrypt"
)

const (
	SessionCookieName = "kb_session"
	SessionTokenBytes = 32
)

// VerifyCredentials checks the single configured user. bcrypt always runs,
// even for a wrong username, to avoid leaking validity via timing.
func VerifyCredentials(username, password, expectedUsername, expectedHash string) bool {
	hashErr := bcrypt.CompareHashAndPassword([]byte(expectedHash), []byte(password))
	u1 := sha256.Sum256([]byte(username))
	u2 := sha256.Sum256([]byte(expectedUsername))
	userOK := subtle.ConstantTimeCompare(u1[:], u2[:]) == 1
	return userOK && hashErr == nil
}

// GenerateSessionToken returns a random base64url token and its SHA-256 hash.
func GenerateSessionToken() (string, []byte, error) {
	buf := make([]byte, SessionTokenBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", nil, err
	}
	token := base64.RawURLEncoding.EncodeToString(buf)
	return token, HashToken(token), nil
}

// HashToken returns the SHA-256 digest of a raw session token.
func HashToken(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

// NewSessionCookie builds the session cookie for the given token.
func NewSessionCookie(token string, secure bool, ttl time.Duration) *http.Cookie {
	return &http.Cookie{
		Name:     SessionCookieName,
		Value:    token,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   int(ttl.Seconds()),
		Expires:  time.Now().Add(ttl),
	}
}

// ClearSessionCookie expires the session cookie in the client.
func ClearSessionCookie(secure bool) *http.Cookie {
	return &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   secure,
		MaxAge:   -1,
		Expires:  time.Unix(1, 0),
	}
}

// SessionTokenFromRequest extracts the raw session token cookie.
func SessionTokenFromRequest(r *http.Request) (string, bool) {
	c, err := r.Cookie(SessionCookieName)
	if err != nil || c.Value == "" {
		return "", false
	}
	return c.Value, true
}
