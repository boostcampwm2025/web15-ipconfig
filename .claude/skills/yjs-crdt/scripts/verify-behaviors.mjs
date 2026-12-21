// Yjs 동시 편집 동작 확인 스크립트
// 실행: 저장소 루트에서 `node .claude/skills/yjs-crdt/scripts/verify-behaviors.mjs`
// yjs를 업그레이드하면 다시 실행해 reference/verified-behaviors.md의 결과와 비교한다.
import * as Y from 'yjs';

// 같은 초기 상태를 가진 두 문서를 만든다. clientID를 고정해 결과를 재현 가능하게 한다.
const createPair = (setup, clientA = 1, clientB = 2) => {
  const a = new Y.Doc();
  a.clientID = clientA;
  setup(a);
  const b = new Y.Doc();
  b.clientID = clientB;
  Y.applyUpdate(b, Y.encodeStateAsUpdate(a));
  return [a, b];
};

// 각자 변경한 뒤 서로의 상태를 교환한다. 네트워크 지연 중 동시에 편집한 상황과 같다.
const exchange = (a, b) => {
  const fromA = Y.encodeStateAsUpdate(a);
  const fromB = Y.encodeStateAsUpdate(b);
  Y.applyUpdate(a, fromB);
  Y.applyUpdate(b, fromA);
};

const order = (doc) => doc.getArray('order');

const report = (name, a, b, read) => {
  const resultA = JSON.stringify(read(a));
  const resultB = JSON.stringify(read(b));
  const status = resultA === resultB ? '수렴' : '불일치';
  console.log(`${name}: A=${resultA} B=${resultB} (${status})`);
};

// 1. delete + push로 순서 바꾸기
{
  const [a, b] = createPair((d) => order(d).push(['X', 'W']));
  const bringToFront = (d) =>
    d.transact(() => {
      const index = order(d).toArray().indexOf('W');
      order(d).delete(index, 1);
      order(d).push(['W']);
    });
  bringToFront(a);
  bringToFront(b);
  exchange(a, b);
  report('1 delete+push 이동', a, b, (d) => order(d).toArray());
}

// 2. delete(0, length) + push로 목록 전체 교체
{
  const [a, b] = createPair((d) => order(d).push(['react']));
  const replaceAll = (d, list) =>
    d.transact(() => {
      order(d).delete(0, order(d).length);
      order(d).push(list);
    });
  replaceAll(a, ['react', 'vue']);
  replaceAll(b, ['react', 'svelte']);
  exchange(a, b);
  report('2 목록 전체 교체', a, b, (d) => order(d).toArray());
}

// 3. 같은 아이템을 동시에 삭제
{
  const [a, b] = createPair((d) => order(d).push(['X', 'W']));
  order(a).delete(1, 1);
  order(b).delete(1, 1);
  exchange(a, b);
  report('3 같은 아이템 동시 삭제', a, b, (d) => order(d).toArray());
}

// 4. 없으면 추가
{
  const [a, b] = createPair((d) => order(d).push(['X']));
  const addIfMissing = (d) => {
    if (!order(d).toArray().includes('W')) order(d).push(['W']);
  };
  addIfMissing(a);
  addIfMissing(b);
  exchange(a, b);
  report('4 없으면 추가', a, b, (d) => order(d).toArray());
}

// 5. Y.Map 같은 키에 동시에 set: 시각이 더 큰 값이 이기는가?
for (const [clientA, clientB] of [
  [1, 2],
  [2, 1],
]) {
  const [a, b] = createPair(
    (d) => d.getMap('widget').set('focusedAt', 0),
    clientA,
    clientB,
  );
  a.getMap('widget').set('focusedAt', 2000);
  b.getMap('widget').set('focusedAt', 1000);
  exchange(a, b);
  report(
    `5 Map 동시 set (A: clientID ${clientA}, 2000 / B: clientID ${clientB}, 1000)`,
    a,
    b,
    (d) => d.getMap('widget').get('focusedAt'),
  );
}

// 6. Y.Map을 집합으로 사용
{
  const [a, b] = createPair((d) => d.getMap('selected').set('react', true));
  a.getMap('selected').set('vue', true);
  b.getMap('selected').set('svelte', true);
  exchange(a, b);
  report('6a 집합: 서로 다른 키 추가', a, b, (d) =>
    [...d.getMap('selected').keys()].sort(),
  );
}
{
  const [a, b] = createPair((d) => d.getMap('selected').set('react', true));
  a.getMap('selected').delete('react');
  b.getMap('selected').set('react', true);
  exchange(a, b);
  report('6b 집합: 삭제와 다시 set', a, b, (d) =>
    [...d.getMap('selected').keys()].sort(),
  );
}

// 7. transact: update 하나로 묶여 원격에 한 번에 적용되는가?
{
  const [a, b] = createPair((d) => order(d).push(['X', 'W']));
  let updateCount = 0;
  let remoteEventCount = 0;
  a.on('update', (update) => {
    updateCount += 1;
    Y.applyUpdate(b, update);
  });
  order(b).observe(() => {
    remoteEventCount += 1;
  });
  a.transact(() => {
    order(a).delete(1, 1);
    order(a).push(['W']);
  });
  console.log(
    `7 transact 사용: update ${updateCount}개, 원격 이벤트 ${remoteEventCount}번`,
  );
}

// 8. transact 없이 같은 작업
{
  const [a] = createPair((d) => order(d).push(['X', 'W']));
  let updateCount = 0;
  a.on('update', () => {
    updateCount += 1;
  });
  order(a).delete(1, 1);
  order(a).push(['W']);
  console.log(`8 transact 없음: update ${updateCount}개`);
}
