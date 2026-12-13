package gordian

import (
	"strings"
	"testing"
)

// mustCosine is cosineSimilarity for vectors a test knows are the same length.
func mustCosine(a, b []float32) float64 {
	score, err := cosineSimilarity(a, b)
	if err != nil {
		panic(err)
	}
	return score
}

func TestCosineSimilarity_LengthMismatchIsError(t *testing.T) {
	for _, c := range []struct{ a, b []float32 }{
		{[]float32{1, 0, 0}, []float32{1, 0}},
		{[]float32{1, 0}, []float32{1, 0, 0}},
		{[]float32{1}, nil},
		{nil, []float32{1}},
	} {
		if score, err := cosineSimilarity(c.a, c.b); err == nil {
			t.Errorf("lengths %d and %d scored %v, want an error", len(c.a), len(c.b), score)
		}
	}
	if score, err := cosineSimilarity([]float32{3, 4}, []float32{3, 4}); err != nil || score != 1 {
		t.Errorf("a vector against itself = %v, %v, want 1", score, err)
	}
	if score, err := cosineSimilarity([]float32{0, 0}, []float32{3, 4}); err != nil || score != 0 {
		t.Errorf("a zero vector = %v, %v, want 0 and no error", score, err)
	}
}

// TestVectorTopK_LengthMismatchIsError: one stored vector of another length, shorter or longer than
// the query, fails both searches with an error that says so, and leaves other labels searchable.
func TestVectorTopK_LengthMismatchIsError(t *testing.T) {
	for _, stored := range [][]float32{{1, 0}, {1, 0, 0, 0}} {
		g := openTestGraph(t)
		for _, label := range []string{"Fact", "Entity"} {
			id, err := g.AddNodeWithVector(label, nil, []float32{1, 0, 0})
			if err != nil {
				t.Fatal(err)
			}
			if err := g.IndexNodeFilteredVector(label, "room", "a", id, []float32{1, 0, 0}); err != nil {
				t.Fatal(err)
			}
		}
		id, err := g.AddNodeWithVector("Fact", nil, stored)
		if err != nil {
			t.Fatal(err)
		}
		if err := g.IndexNodeFilteredVector("Fact", "room", "a", id, stored); err != nil {
			t.Fatal(err)
		}

		query := []float32{1, 0, 0}
		_, err = g.VectorTopK("Fact", query, 5)
		if err == nil || !strings.Contains(err.Error(), "length mismatch") {
			t.Errorf("VectorTopK over a %d-long vector: err = %v, want a length mismatch", len(stored), err)
		}
		_, err = g.FilteredVectorTopK("Fact", "room", "a", query, 5)
		if err == nil || !strings.Contains(err.Error(), "length mismatch") {
			t.Errorf("FilteredVectorTopK over a %d-long vector: err = %v, want a length mismatch", len(stored), err)
		}
		if got, err := g.VectorTopK("Entity", query, 5); err != nil || len(got) != 1 {
			t.Errorf("another label = %d hits, %v, want 1 and no error", len(got), err)
		}
	}
}
