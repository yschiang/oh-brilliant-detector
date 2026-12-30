cd "$(dirname "$0")"
W=bW,cW,bX,cX,A,A2,B,Bo,T60,T70,T80,BT70,w1,w1B,w1P,m2P,max2,mean2,abs
P=$1; R=$2; R2=$3
for m in latency queue cpu; do node sweepworlds.js ${P}q_$m $m 6 $R $W; done
for K in 3 12; do for m in latency queue cpu; do node sweepworlds.js ${P}k${K}_$m $m $K $R2 w1,w1B,w1P,m2P,max2,mean2,B,Bo one,two,all,normal,busy,holiday; done; done
echo done
