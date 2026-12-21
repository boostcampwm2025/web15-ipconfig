# 사례: 위젯 복제 버그 (#305, PR #312)

## 현상

- 위젯이 2~3개로 복제되어 보였다. 복제된 위젯은 `zIndex`만 다르고 `widgetId`, `createdAt`, `content`는 같았다.
- 팀원들이 직접 써 봐도 재현이 잘 되지 않았다. 두 명 이상이 네트워크 지연 시간 안에 같은 위젯을 클릭해야만 나타났다.

## 처음 의심한 곳과 실제 원인

- 처음에는 Yjs 데이터를 Zustand 상태로 옮기는 과정에서 위젯이 복제된다고 보고 Zustand devtools로 상태를 추적했다.
- 복제된 위젯이 `zIndex`만 달랐다. 당시 `zIndex`는 `widgetOrder` 배열 안의 위치로 계산했으므로, **Y.Doc의 순서 배열 자체에 같은 위젯 ID가 여러 번 들어 있다**는 뜻이었다.

## 문제 코드

```ts
export const bringToFrontAction = (widgetId: string) => {
  doc.transact(() => {
    const widgetOrder = getWidgetOrderArray();
    const index = widgetOrder.toArray().indexOf(widgetId);
    if (index > -1) {
      widgetOrder.delete(index, 1);
      widgetOrder.push([widgetId]);
    }
  });
};
```

`transact()`로 묶었으니 동시에 눌러도 안전하다고 생각했다.

## 왜 중복이 생겼나

| 연산               | 클라이언트 A      | 클라이언트 B      | 병합 결과    |
| ------------------ | ----------------- | ----------------- | ------------ |
| `delete(index, 1)` | 기존 아이템 삭제  | 같은 아이템 삭제  | 한 번만 삭제 |
| `push([widgetId])` | 새 아이템(A의 ID) | 새 아이템(B의 ID) | 둘 다 추가   |

- Yjs의 병합은 정상이었다. push한 두 아이템은 Yjs 아이템 ID가 다르므로 둘 다 남는 것이 맞다.
- "순서 배열에 위젯 ID는 하나만 있어야 한다"는 규칙은 앱의 규칙이라 Yjs도, `transact()`도 지켜 주지 않았다.

## 재현 방법

로컬 E2E는 지연이 거의 없어 재현되지 않았다. 두 Y.Doc의 업데이트를 큐에 쌓아 두었다가 각자 실행한 뒤 전달하는 단위 테스트로 재현했다(`concurrency-testing.md`).

```
Client A 결과: ['WIDGET_X', 'CODE_FORMAT', 'CODE_FORMAT']
Client B 결과: ['WIDGET_X', 'CODE_FORMAT', 'CODE_FORMAT']
```

## 해결

`widgetOrder` 배열을 없애고, 위젯마다 `focusedAt` 시각을 Y.Map에 `set`한 뒤 렌더링할 때 정렬한다.

```ts
export const bringToFrontLogic = (widgetMap: Y.Map<unknown>) => {
  widgetMap.set('focusedAt', Date.now());
};
```

- 같은 키에 대한 `set`은 값 하나로 수렴하므로 중복이 생길 수 없다.
- 동시에 클릭하면 clientID로 승자가 정해져 "나중 클릭"이 이긴다는 보장은 없다. 하지만 모든 화면에서 같은 순서가 되므로 이 기능에는 충분하다(`verified-behaviors.md` 5번).

## 교훈

- 라이브러리가 보장하는 것(수렴, 원자성)과 앱이 지켜야 할 규칙(중복 금지)을 구분한다.
- 앱의 규칙은 그 규칙을 구조로 보장하는 Yjs 타입(Y.Map의 키)에 맡긴다.
- 원인은 추측하지 말고 devtools와 재현 테스트로 데이터를 먼저 확인한다.
