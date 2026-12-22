+++
kind = "chess"
title = "Royal knight fork"
track = "chess"
skills = ["chess.tactics"]
fen = "1q4k1/5ppp/8/3N4/8/8/5PPP/6K1 b - - 0 1"
setup = "Qc8"
moves = ["Ne7+", "Kf8", "Nxc8"]
goal = "best"
+++
Black's queen just stepped to c8. Find the winning tactic for White.

## Explanation

`Ne7+` forks Black's king on g8 and queen on c8. Because the king is in check, Black has no time to save the queen, and `Nxc8` wins it outright.

## Hint

Look for a square from which the knight attacks both the king and the queen at once.
