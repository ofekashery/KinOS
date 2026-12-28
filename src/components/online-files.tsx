import { CopyPrompt } from '@/components/copy-prompt'
import { buttonVariants } from '@/components/ui/button'
import { downloadPrompt } from '@/data/prompts'
import { cn } from '@/lib/utils'
import { isOnline } from '@/media/kind'
import type { FamilyTree } from '@/model/types'

export const onlineFiles = (tree: FamilyTree) => tree.report.media.filter(isOnline).length

/** KinOS never goes online with a tree, so an agent of the user's choice downloads the linked files. */
export function OnlineFiles({
  tree,
  fileName,
  className,
}: {
  tree: FamilyTree
  fileName: string
  className?: string
}) {
  const count = onlineFiles(tree)
  if (!count) return null
  return (
    <section className={cn('text-sm', className)}>
      <h2 className="font-medium">
        {count === 1 ? '1 file is online' : `${count.toLocaleString('en')} files are online`}
      </h2>
      <p className="mt-1 text-muted-foreground text-pretty">
        KinOS does not download them. An AI agent that can work with files on your computer can bring them
        into the folder of your tree. What it reads goes to its provider.
      </p>
      <CopyPrompt
        text={downloadPrompt(fileName, count, tree.report.version)}
        className={cn(buttonVariants({ variant: 'secondary' }), 'mt-3')}
      >
        Copy a prompt for your agent
      </CopyPrompt>
    </section>
  )
}
