+++
kind = "lesson"
title = "Back-rank mates"
track = "chess"
skills = ["chess.tactics"]
topic = "chess.tactics/back-rank"
minutes = 2

[[sources]]
title = "Back-rank checkmate (Wikipedia)"
url = "https://en.wikipedia.org/wiki/Back-rank_checkmate"

[[checks]]
segment = 1
prompt = "White to move. Deliver back-rank checkmate."
fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
play = ["Re8#"]
goal = "best"
explanation = "Re8# attacks the king along the eighth rank, and Black's own pawns on f7, g7 and h7 block every escape square."
+++
Why a king tucked behind its own pawns can be mated in one move, and how to spot the pattern.

## The trapped king

Castling keeps your king safe behind three pawns, but if none of those pawns has moved, the king has no escape square on the seventh rank. Whenever the eighth rank is unguarded, a rook or queen sliding onto it delivers checkmate at once.

```chess
fen = "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1"
moves = ["Re8#"]
view = "white"
arrows = ["e1e8"]
squares = ["f7", "g7", "h7"]
caption = "Black's own pawns trap the king on the back rank."
```

Before moving a rook or queen away from your own back rank, check that your king either has a flight square or enough defenders left behind.
