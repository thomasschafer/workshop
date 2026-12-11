#!/usr/bin/env perl
# Runs a command, stopping it and everything it started if it takes longer than the seconds
# given, and exits as it did, or with 124 if it was stopped. In Perl, as every runner has it.
#
#   perl .github/scripts/time-limit.pl 300 npx playwright install webkit
use strict;
use warnings;

my $seconds = shift @ARGV;
die "usage: time-limit.pl SECONDS COMMAND...\n" unless defined $seconds && $seconds =~ /^\d+$/ && @ARGV;

my $pid = fork() // die "can't start $ARGV[0]: $!\n";
if ($pid == 0) {
    # A group of its own, so what it starts can be stopped with it.
    setpgrp(0, 0);
    exec @ARGV or die "can't run $ARGV[0]: $!\n";
}
local $SIG{ALRM} = sub {
    print STDERR "$ARGV[0] took more than ${seconds}s; stopping it.\n";
    kill 'TERM', -$pid;
    sleep 5;
    kill 'KILL', -$pid;
    waitpid($pid, 0);
    exit 124;
};
alarm $seconds;
waitpid($pid, 0);
alarm 0;
exit($? & 127 ? 128 + ($? & 127) : $? >> 8);
