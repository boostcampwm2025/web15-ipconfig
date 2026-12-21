# 두 Y.Doc 동시성 테스트 작성법

동시 편집 버그는 두 사용자의 변경이 네트워크 지연 시간 안에 겹칠 때만 나타난다.
로컬 E2E는 지연이 거의 없어 재현이 어렵다. 대신 단위 테스트에서 Y.Doc 두 개를 만들고 **업데이트 전달 시점을 직접 제어**한다.

테스트 파일 위치·이름·AAA 패턴 등 일반 규칙은 `frontend-test` 스킬을 따른다. Yjs 테스트는 Node 환경인 `*.test.ts`로 작성한다.

---

## 기본 도구: 업데이트 큐

각 문서의 update를 바로 전달하지 않고 큐에 쌓아 두었다가 원하는 순서로 보낸다.
실제 예시는 `frontend/src/common/api/yjs/actions/widgetFrame.test.ts`의 `createSyncedDocsWithUpdateQueue`다.

```ts
import * as Y from 'yjs';

interface SyncPair {
  docA: Y.Doc;
  docB: Y.Doc;
  flushBoth: (order?: 'A_FIRST' | 'B_FIRST') => void;
}

function createSyncedDocsWithUpdateQueue(): SyncPair {
  const docA = new Y.Doc();
  const docB = new Y.Doc();
  const updatesA: Uint8Array[] = [];
  const updatesB: Uint8Array[] = [];

  docA.on('update', (update: Uint8Array) => updatesA.push(update));
  docB.on('update', (update: Uint8Array) => updatesB.push(update));

  const flushAtoB = () => {
    while (updatesA.length) Y.applyUpdate(docB, updatesA.shift()!);
  };
  const flushBtoA = () => {
    while (updatesB.length) Y.applyUpdate(docA, updatesB.shift()!);
  };

  const flushBoth = (order: 'A_FIRST' | 'B_FIRST' = 'A_FIRST') => {
    if (order === 'A_FIRST') {
      flushAtoB();
      flushBtoA();
    } else {
      flushBtoA();
      flushAtoB();
    }
  };

  return { docA, docB, flushBoth };
}
```

- 초기 상태는 docA에서 만든 뒤 `flushBoth()`로 docB에 전달해 두 문서를 같은 상태에서 시작한다.
- "동시에 실행"은 docA와 docB에서 각각 함수를 실행한 뒤 아직 `flushBoth()`를 부르지 않은 상태다.
- `flushBoth()`가 네트워크 전달에 해당한다.

---

## 테스트할 액션 분리

테스트하려면 액션이 전역 `doc`이 아니라 **인자로 받은 Y 타입**을 다루도록 로직을 분리한다.

```ts
// 테스트 가능한 로직: 인자로 받은 Map만 다룬다
export const bringToFrontLogic = (widgetMap: Y.Map<unknown>) => {
  widgetMap.set('focusedAt', Date.now());
};

// 실제 액션: 전역 doc에서 대상을 찾아 로직을 호출한다
export const bringToFrontAction = (widgetId: string) => {
  doc.transact(() => {
    const widgetMap = getWidgetMap(widgetId);
    if (!widgetMap) return;
    bringToFrontLogic(widgetMap);
  });
};
```

---

## 꼭 넣을 시나리오

| 시나리오            | 내용                                                      | 잡아내는 버그                                |
| ------------------- | --------------------------------------------------------- | -------------------------------------------- |
| 같은 대상 동시 수정 | 두 문서가 같은 위젯·같은 필드를 동시에 수정               | 중복, 목록 합쳐짐 (verified-behaviors 1·2·4) |
| 다른 대상 동시 수정 | 서로 다른 위젯·필드를 동시에 수정                         | 한쪽 변경 유실                               |
| 전달 순서 바꾸기    | `flushBoth('A_FIRST')`와 `flushBoth('B_FIRST')` 모두 확인 | 순서에 따라 결과가 달라지는 문제             |
| 여러 번 반복        | 무작위 전달 순서로 여러 라운드 반복                       | 드물게 나타나는 문제                         |

---

## 무엇을 검증하나

1. **수렴**: 두 문서의 결과가 같다. Yjs는 거의 항상 수렴하므로 이것만으로는 부족하다.
2. **앱의 규칙**: 수렴한 결과가 앱의 규칙을 지킨다. 이것이 핵심이다.
   - 순서 배열·선택 목록에 같은 ID가 하나만 있는가
   - 원소 개수가 기대와 같은가
   - 선택 개수 제한 같은 도메인 규칙을 지키는가

```ts
it('두 사용자가 동시에 같은 위젯을 올려도 위젯 ID가 중복되지 않는다', () => {
  // Arrange
  const { docA, docB, flushBoth } = createSyncedDocsWithUpdateQueue();
  initWidgets(docA, ['WIDGET_X', 'CODE_FORMAT']);
  flushBoth();

  // Act: 전달 전에 각자 실행 = 네트워크 지연 중 동시 클릭
  bringToFront(docA, 'CODE_FORMAT');
  vi.advanceTimersByTime(100);
  bringToFront(docB, 'CODE_FORMAT');
  flushBoth();

  // Assert: 수렴 + 앱의 규칙
  expect(getWidgetOrder(docA)).toEqual(getWidgetOrder(docB));
  expectNoDuplicates(getWidgetOrder(docA));
});
```

---

## 주의할 점

- `Date.now()`에 의존하는 값은 `vi.useFakeTimers({ now: 0 })`과 `vi.advanceTimersByTime()`으로 제어한다.
- 동시 set의 승자는 clientID로 정해진다. "나중에 실행한 쪽이 이긴다"를 기대값으로 쓰지 않는다. 필요하면 `doc.clientID`를 직접 지정해 결과를 고정한다.
- 테스트가 실패하면 먼저 고칠 코드가 아니라 **앱의 규칙을 깨는 패턴**(SKILL.md의 피해야 할 패턴 표)을 쓰고 있는지 확인한다.
