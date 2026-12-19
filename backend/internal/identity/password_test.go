package identity

import "testing"

func TestPasswordHash(t *testing.T) {
	const password = "long enough secret!"
	a, err := encodePassword(password)
	if err != nil {
		t.Fatal(err)
	}
	b, err := encodePassword(password)
	if err != nil {
		t.Fatal(err)
	}
	if len(a) != 48 || string(a) == string(b) {
		t.Fatal("invalid salted hash")
	}
	if !verifyPassword(password, a) || verifyPassword("incorrect", a) || verifyPassword(password, nil) {
		t.Fatal("verification failed")
	}
}
func TestPasswordPolicy(t *testing.T) {
	if validNewPassword("short") || !validNewPassword("long enough password") {
		t.Fatal("bad policy")
	}
}
