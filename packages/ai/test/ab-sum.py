import json,sys
for tag in sys.argv[1:]:
    t={}
    for line in open(f'/tmp/ab_{tag}.jsonl'):
        for k,v in json.loads(line).items(): t[k]=t.get(k,0)+v
    g=t['games']
    print(f"{tag}: {g} games  W{t['w']} D{t['d']} L{t['l']} (W-L {t['w']-t['l']:+d})  TDs {t['tdFor']}-{t['tdAg']} ({t['tdFor']-t['tdAg']:+d})  passes {t['passes']} ({t['completions']} caught)  hand-offs {t['handoffs']}  cas {t['cas']}-{t['casAg']}  ball lost {t['lostBall']}/{t['turnsWithBall']}  {t['ms']/g/1000:.1f}s/game")
