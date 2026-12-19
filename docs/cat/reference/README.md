# ラグドールの四面図と生成プロンプト

[立ち姿](standing.png) · [座り姿](seated.png)

内蔵の画像生成ツール（image_gen）で、下絵を参照して生成した。以下は送信時の原文。

## 立ち姿

生成時は立位のポーズと画風の参考に下絵を使用した。

```text
Use case: precise-object-edit. Change the cat breed in the whole supplied four-view modeling reference sheet to an unmistakable beautiful mature RAGDOLL. Same hand-painted luminous Japanese animated film art direction, cool translucent lavender fur shadows, warm ivory highlights, restrained brush detail, same pale blue-grey background and clean composition. Replace the entire shorthaired calico in each view with the very same adult seal tortie bicolor Ragdoll seen from four sides.
Breed is critical: a long substantial rectangular body with strong bone, broad gentle modified wedge head, rounded muzzle, medium wide-set ears with gently rounded tips, large brilliant sapphire blue oval eyes with small natural glints, sweet calm expression and pink nose. The silky semi-long coat lies with gravity, luxurious flowing white neck ruff and bib, soft breeches, broad white tufted paws and one long full feathered plume tail. Preserve a clear anatomical silhouette and visible air under belly. Realistic adult proportions.
Authentic bicolor Ragdoll: crisp white inverted V rising up the center of the nose between the eyes, deep seal brown mask around BOTH eyes to ears, with a warm apricot tortoiseshell wash over cat’s LEFT temple and left ear (viewer RIGHT in front view, LEFT in back view, orange fleck visible in left-facing profile). Cat's right ear and temple solid dark seal. Body a much lighter soft warm fawn mantle over an ivory back gradually melting to white on flanks, chest, underside and all four legs. NO bold calico spots on the body. A deep seal brown plume tail with just a soft glint of caramel tortie marbling, no rings.
Preserve the reference's four views and relaxed four-legged standing pose precisely. Wide sheet, top left perfectly straight FRONT, top right LEFT SIDE nose facing left, bottom left straight BACK facing directly away, bottom right RIGHT SIDE nose facing right. Identical height, angle and scale in each view. Keep all feet distinguishable in side views, gently staggered and planted. Keep long tail gracefully extending backward, well clear of floor and hind legs, tip curling to cat's left as in input. Ensure clear margins around all ears, paws, tails. Plain diffuse skylight, no ground lines, no collar or accessories, omit long whisker strands for modeling, no scenery, labels, text or frames.
```

## 座り姿

1枚目に[ラグドールの立ち姿](standing.png)、2枚目に着座ポーズの下絵を指定した。

```text
Use case: identity-preserve. Make a square SEATED four-view turnaround of the exact mature Ragdoll cat in image 1. Image 1 is the definitive character, face, breed, markings, fur length, colors, soft painterly Japanese animated film style and pale blue background. Image 2 is ONLY a template for the seated body posture, viewing angles, tail occlusion and square 2 by 2 composition. Replace all four cats in image 2 with the single Ragdoll from image 1. Discard all calico markings, short hair and amber eyes of image 2.
Lock the standing Ragdoll's precise broad gentle head, intensely blue oval eyes, pink nose, white inverted V between the eyes, seal brown mask and ears, asymmetric apricot brush of color on the cat's own LEFT temple and left ear only (viewer right in front, viewer left in rear, visible in left-facing profile only). Same light fawn mantle melting into ivory white flanks, pure white legs, silky flowing semi-long fur, rich white ruff, broad paws and long fluffy deep seal brown plume tail with a soft caramel glint. Fine tapered fur with warm highlights and cool lavender-blue shadows.
Sit softly upright, head level and aligned with body, two straight white forelegs and paws visible, folded hind legs, relaxed natural pose. Same seated pose rotated exactly in 90 degree steps. Tail rests curled along the cat's own LEFT haunch. TOP LEFT exact FRONT, tail visible to viewer right. TOP RIGHT exact LEFT profile, nose facing LEFT, tail along near thigh. BOTTOM LEFT straight REAR, tail sweeping to viewer LEFT, no visible face. BOTTOM RIGHT exact RIGHT profile, nose facing RIGHT, whole tail hidden on far side behind body, white haunch and rear paw fully visible, like the pose template. No tail visible in this last view.
Square canvas, four complete well-separated full body drawings at equal scale, clear room above all ears and below paws, centered in their own quadrants. Plain soft blue background as image 1, no labels, no borders, no accessories, no collar, no long whisker strands, diffuse light, no floor line.
```

## 毛の厚みを除いた形の参考資料

[立ち姿の下地](body-standing.webp) · [座り姿の下地](body-seated.webp)

上の2枚で、頭骨や胸郭、折りたたんだ脚、尻尾の芯の太さを判断する。仕上がりの輪郭は従来の四面図で確認する。生成した左右の図には差があるため、下地と被毛の境界は[実際のモデルを回して見るページ](../viewer.html)でも、「毛あり」と「下地だけ」を切り替えて確認する。ページはHTTPサーバー経由で開く。

### 立ち姿の下地

[立ち姿](standing.png)を指定した。

```text
Use case: identity-preserve. This input is the reference for one adult Ragdoll cat. Create a matching clean modeling sheet, same 4 views, as a guide for the underlying body geometry before long fur is groomed. Retain the same healthy, sturdy adult proportions, head and ear shapes, blue eyes, white inverted V and asymmetrical seal tortie bicolor point markings, left ear apricot and right ear dark brown, same leg placement and tail pose. Short, very close clipped coat all over, smooth contours on the chest, neck, belly, upper legs and tail, a slim natural cat tail following the centerline of the original tail. No mane, no ruff, no feathering, no fluffy cheeks or tufts. Keep a solid broad chest, natural muscular shoulders and haunches and a gentle waist, visible elbow and hock. Natural feline anatomy. Orthographic front, left side, back, right side in the identical grid and neutral light blue studio background. No shadows on floor, text, labels, collars or props.
```

### 座り姿の下地

1枚目に[座り姿](seated.png)、2枚目に[立ち姿の下地](body-standing.webp)を指定した。

```text
Use case: identity-preserve. Create a square four-view modeling sheet of this same adult Ragdoll in a seated posture, before adding the long coat. Image 1 is the reference for the pose, layout, camera and face. Image 2 shows the exact short clipped coat for the body before the fur layer, match it. Maintain a full healthy cat anatomy and the blue eyes, ivory white and soft fawn and seal tortie bicolor markings, apricot on the cat's own left temple and ear only. Remove the mane, neck fluff, long hair at the haunches and feathering of the tail in all 4 views. Show the natural contours of the shoulders, rib cage, muscles, folded rear legs, hocks, large white paws and the slim tapered tail resting on the ground along the cat's own left hip. Square sheet, 4 equal sized cats in exactly orthographic front, left profile looking left, back, and right profile looking right. Keep original layout including which side the tail appears on. Soft blue empty background. No collars, text, props, labels or floor.
```

## Meshy 7.5で四足の下地を生成

[立ち姿の下地](body-standing.webp)の4方向をPNGで個別に切り出した。前後脚、腹の下、尻尾と腿の間に隙間があり、立体を復元するときに部位を区別しやすい。座り姿の図は後から姿勢を決めるときに使った。

| 入力順 | 左上の座標 (px) | 幅 × 高さ (px) |
| --- | --- | --- |
| 正面 | 40, 0 | 476 × 476 |
| 左向き | 590, 0 | 824 × 476 |
| 背面 | 42, 478 | 436 × 506 |
| 右向き | 478, 478 | 842 × 506 |

[生成したGLB原本](meshy-standing.glb) は Multi Image to 3D、`meshy-7.5`、リメッシュあり、三角形30,000面、テクスチャあり、追加のPBRマップなし。タスクIDは `01a28523-bd3c-76d4-aca2-1f873fdfdf03`。テクスチャの指示は次のとおり。

```text
One adult seal tortie bicolor Ragdoll cat standing naturally on four paws, exactly as in the four references. Smooth short close-clipped coat. Clean soft base color with no cast shadows. Sapphire blue eyes with dark pupils, soft pink nose. White inverted V rising between the eyes, dark chocolate mask with a warm apricot patch on the cat's own LEFT ear and temple only. White chest and all four legs, pale warm fawn mantle along back, slim deep chocolate seal tail. No long fur, fringe, collar or accessories.
```
