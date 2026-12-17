#!/bin/zsh
# Runs each tasks/NN.md through Tirion in order; commits on success. MODEL env picks the model.
cd "${0:A:h}/.."
for f in tasks/[0-9][0-9].md; do
  n=$(basename $f .md); d=tasks/.out; mkdir -p $d
  [[ -f $d/$n.done ]] && continue
  for try in 1 2 3; do
    sleep ${GAP:-45}
    ~/.local/bin/tirion --prompt "@$f" --mode build --build-provider-profile ${PROVIDER:-google} --build-base-model ${MODEL:-gemini-3.1-flash-lite} --in-process --access workspace --prompt-permission-mode allow-and-record --format result-json --timeout 1500 > $d/$n.json 2>$d/$n.err
    st=$(python3 -c "import json;print(json.load(open('$d/$n.json'))['outcome']['status'])" 2>/dev/null)
    echo "$(date +%H:%M) $n try$try $st"
    [[ $st == completed ]] && { touch $d/$n.done; git add -A; git reset -q tasks/.out; git commit -qm "$(cat tasks/$n.msg)"; break; }
    grep -q "per day" $d/$n.err && { echo "daily quota hit, stopping"; exit 2; }
  done
done
echo ALLDONE
